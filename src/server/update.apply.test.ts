import fileSystem from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommandRunner } from "./autostart.contract.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import type { LaunchResult } from "./service.launch.ts";
import type { ServiceLog, ServiceLogEvent } from "./service.log.ts";
import { readPidRecord, writePidRecord } from "./service.pid.ts";
import { type ApplyDependencies, applyUpdate, parseApplyArguments } from "./update.apply.ts";
import { readInstalledVersion } from "./update.install.ts";
import { createUpdateRecord } from "./update.record.ts";

const SERVER_FOLDER = path.dirname(fileURLToPath(import.meta.url));
const SESSIONS = [{ sessionId: "page-session", createdAt: 1, seenAt: 2 }];
const NOW = new Date("2026-12-13T12:00:00.000Z");
const REQUEST = { version: "0.18.0", port: 4180, afterPid: 4100 };
const STATIC_IMPORT = /^import\s+(?!type\s)[^;]*?from\s+"([^"]+)";/gms;

let directory = "";
let packageRoot = "";

beforeEach(async () => {
  directory = await createScratchFolder("apply");
  packageRoot = path.join(directory, "global", "flex-patchbay");
  await fileSystem.mkdir(packageRoot, { recursive: true });
  await writeInstalledVersion("0.17.1");
});

afterEach(async () => {
  await removeScratchFolder(directory);
});

async function writeInstalledVersion(version: string): Promise<void> {
  await fileSystem.writeFile(
    path.join(packageRoot, "package.json"),
    JSON.stringify({ name: "flex-patchbay", version }),
  );
}

type Scenario = {
  failingInstalls?: string[];
  failingStarts?: string[];
  reportedVersion?: string;
  notifyFailure?: string;
};

// why: the fakes act on the scratch folder as npm and a new proxy would, so the test reads the same files the update process reads
function createDependencies(scenario: Scenario) {
  const commands: string[] = [];
  const lines: { event: ServiceLogEvent; message: string }[] = [];
  const launches: { port: number; sessions: unknown }[] = [];
  const ended: number[] = [];
  const notices: unknown[] = [];
  let nextPid = 5000;
  const runner: CommandRunner = async (command) => {
    commands.push(command);
    const version = /flex-patchbay@(\S+)/.exec(command)?.[1] ?? "";

    if (scenario.failingInstalls?.includes(version)) {
      throw Object.assign(new Error("Command failed"), { stderr: "npm error code E404" });
    }

    await writeInstalledVersion(version);

    return { stdout: "", stderr: "" };
  };
  const launch = async (port: number, sessions: unknown): Promise<LaunchResult> => {
    launches.push({ port, sessions });
    const installed = (await readInstalledVersion(packageRoot)) ?? "";

    if (scenario.failingStarts?.includes(installed)) {
      const failed: LaunchResult = {
        isOk: false,
        reason: "the proxy stopped before it started (exit code 1)",
        fix: "see proxy.log",
      };

      return failed;
    }

    nextPid += 1;
    await writePidRecord(directory, {
      pid: nextPid,
      port,
      version: scenario.reportedVersion ?? installed,
      mode: "service",
      startedAt: NOW.toISOString(),
    });
    const started: LaunchResult = { isOk: true, address: `http://127.0.0.1:${port}`, pid: nextPid };

    return started;
  };
  const log: ServiceLog = {
    write: async (event, message) => {
      lines.push({ event, message });
    },
  };
  const dependencies: ApplyDependencies = {
    settingsDirectory: directory,
    packageRoot,
    runner,
    log,
    record: createUpdateRecord(directory),
    launch,
    waitForExit: async () => true,
    endProcess: (pid) => {
      ended.push(pid);
    },
    notify: async (notice) => {
      notices.push(notice);

      return scenario.notifyFailure;
    },
    now: () => NOW,
  };
  const fake = { dependencies, commands, lines, launches, ended, notices };

  return fake;
}

function applyWith(fake: ReturnType<typeof createDependencies>) {
  const applied = applyUpdate({
    request: REQUEST,
    previous: "0.17.1",
    sessions: SESSIONS,
    dependencies: fake.dependencies,
  });

  return applied;
}

describe("applyUpdate", () => {
  it("installs the exact version, starts it with the page sessions and clears an old failure", async () => {
    const fake = createDependencies({});
    await fake.dependencies.record.rememberFailure({
      version: "0.17.9",
      at: NOW.toISOString(),
      reason: "older failure",
    });

    const actual = await applyWith(fake);
    const actualRecord = await readPidRecord(directory);
    const actualFailure = await fake.dependencies.record.readFailure();

    const expectedCommands = ["npm install -g flex-patchbay@0.18.0 --ignore-scripts"];
    const expectedLaunches = [{ port: 4180, sessions: SESSIONS }];

    expect(actual).toEqual({ kind: "updated", pid: 5001 });
    expect(fake.commands).toEqual(expectedCommands);
    expect(fake.launches).toEqual(expectedLaunches);
    expect(actualRecord?.version).toBe("0.18.0");
    expect(actualFailure).toBeUndefined();
  });

  it("starts the previous version again when the install fails, without reinstalling it", async () => {
    const fake = createDependencies({ failingInstalls: ["0.18.0"] });

    const actual = await applyWith(fake);
    const actualFailure = await fake.dependencies.record.readFailure();
    const actualRecord = await readPidRecord(directory);

    const expectedCommands = ["npm install -g flex-patchbay@0.18.0 --ignore-scripts"];

    expect(actual.kind).toBe("rolled-back");
    expect(fake.commands).toEqual(expectedCommands);
    expect(actualRecord?.version).toBe("0.17.1");
    expect(actualFailure?.version).toBe("0.18.0");
    expect(actualFailure?.reason).toContain("npm error code E404");
  });

  it("reinstalls and starts the previous version when the new one does not start", async () => {
    const fake = createDependencies({ failingStarts: ["0.18.0"] });

    const actual = await applyWith(fake);
    const actualInstalled = await readInstalledVersion(packageRoot);
    const actualEvents = fake.lines.map((line) => line.event);

    const expectedCommands = [
      "npm install -g flex-patchbay@0.18.0 --ignore-scripts",
      "npm install -g flex-patchbay@0.17.1 --ignore-scripts",
    ];

    expect(actual.kind).toBe("rolled-back");
    expect(fake.commands).toEqual(expectedCommands);
    expect(actualInstalled).toBe("0.17.1");
    expect(fake.launches).toHaveLength(2);
    expect(actualEvents).toContain("update.rollback");
  });

  it("ends a proxy that reports another version, then rolls back", async () => {
    const fake = createDependencies({ reportedVersion: "0.17.1" });

    const actual = await applyWith(fake);

    expect(actual.kind).toBe("rolled-back");
    expect(fake.ended).toEqual([5001]);
  });

  it("stops with the command that fixes it when even the previous version does not start", async () => {
    const fake = createDependencies({ failingStarts: ["0.18.0", "0.17.1"] });

    const actual = await applyWith(fake);
    const actualLast = fake.lines.at(-1);
    const actualStopped = await fake.dependencies.record.readStopped();
    const actualFailure = await fake.dependencies.record.readFailure();

    const expectedFix = `run "npm i -g flex-patchbay@0.17.1", then "flex-patchbay"`;

    expect(actual).toEqual({ kind: "stopped", reason: expect.any(String), fix: expectedFix });
    expect(actualLast?.event).toBe("update.failed");
    expect(actualLast?.message).toContain(expectedFix);
    expect(actualStopped).toEqual({
      at: NOW.toISOString(),
      version: "0.18.0",
      reason: expect.stringContaining("0.17.1"),
      fix: expectedFix,
    });
    expect(actualFailure?.version).toBe("0.18.0");
    expect(fake.notices).toEqual([{ version: "0.18.0", fix: expectedFix }]);
  });

  it("logs why the system notification of a stop was not shown", async () => {
    const fake = createDependencies({
      failingStarts: ["0.18.0", "0.17.1"],
      notifyFailure: "spawn notify-send ENOENT",
    });

    await applyWith(fake);
    const actualLast = fake.lines.at(-1);

    expect(actualLast?.event).toBe("update.failed");
    expect(actualLast?.message).toContain("notify-send ENOENT");
  });

  it("shows no notification when the update works or rolls back", async () => {
    const working = createDependencies({});
    const rolling = createDependencies({ failingStarts: ["0.18.0"] });

    await applyWith(working);
    await applyWith(rolling);

    expect(working.notices).toEqual([]);
    expect(rolling.notices).toEqual([]);
  });
});

describe("parseApplyArguments", () => {
  it("reads the version, the port and the pid to wait for", () => {
    const actual = parseApplyArguments([
      "--apply-update",
      "0.18.0",
      "--port",
      "4180",
      "--after-pid",
      "4100",
    ]);

    expect(actual).toEqual(REQUEST);
  });

  it.each([
    [["--apply-update", "latest", "--port", "4180", "--after-pid", "1"]],
    [["--apply-update", "0.18.0", "--port", "70000", "--after-pid", "1"]],
    [["--apply-update", "0.18.0", "--port", "4180"]],
    [["--port", "4180", "--after-pid", "1"]],
  ])("refuses %j", (argv) => {
    const actual = parseApplyArguments(argv);

    expect(actual).toBeUndefined();
  });
});

describe("update process imports", () => {
  it("never reaches the keyring, whose .node Windows locks", async () => {
    const reached = await collectRuntimeImports("update.apply.ts");

    const actualKeyring = [...reached].filter(
      (name) => name.includes("@napi-rs/keyring") || name.includes("secret.keychain"),
    );

    expect(reached.size).toBeGreaterThan(5);
    expect(actualKeyring).toEqual([]);
  });
});

// why: type-only imports vanish when TypeScript compiles, so only value imports count as what the process loads
async function collectRuntimeImports(entry: string): Promise<Set<string>> {
  const reached = new Set<string>();
  const pending = [entry];

  while (pending.length > 0) {
    const file = pending.pop() ?? "";
    const text = await fileSystem.readFile(path.join(SERVER_FOLDER, file), "utf8");

    for (const match of text.matchAll(STATIC_IMPORT)) {
      const name = match[1] ?? "";
      const local = name.startsWith("./") ? name.slice(2) : undefined;

      if (!reached.has(name) && local !== undefined) {
        pending.push(local);
      }

      reached.add(name);
    }
  }

  return reached;
}
