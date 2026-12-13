import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fileSystem from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseCliCommand } from "./cli.parse.ts";

const CLI_FILE = fileURLToPath(new URL("./cli.start.ts", import.meta.url));
const PACKAGE_FILE = new URL("../../package.json", import.meta.url);
const packageVersion: string = JSON.parse(fileSystem.readFileSync(PACKAGE_FILE, "utf8")).version;
const START_TIMEOUT_MS = 10_000;

describe("parseCliCommand", () => {
  it("prints the package version for --version", () => {
    const argv = ["--version"];

    const expected = { kind: "reply", reply: { exitCode: 0, text: packageVersion } };
    const actual = parseCliCommand(argv, {});

    expect(actual).toEqual(expected);
  });

  it("prints the help for --help", () => {
    const argv = ["--help"];

    const expectedUsage = "Usage: flex-patchbay [command] [options]";
    const actual = parseCliCommand(argv, {});
    const actualText = actual.kind === "reply" ? actual.reply.text : "";

    expect(actualText).toContain(expectedUsage);
  });

  it("starts in the background on port 4180 and opens the page when no option is given", () => {
    const argv: string[] = [];

    const expected = { kind: "start", port: 4180, shouldOpen: true, mode: "background" };
    const actual = parseCliCommand(argv, {});

    expect(actual).toEqual(expected);
  });

  it("marks a service that adopts its parent's page sessions, and refuses the flag elsewhere", () => {
    const expectedAdopting = {
      kind: "start",
      port: 4180,
      shouldOpen: true,
      mode: "service",
      shouldAdoptSessions: true,
    };
    const expectedExitCode = 2;
    const actualAdopting = parseCliCommand(["--service", "--adopt-sessions"], {});
    const actualMisplaced = parseCliCommand(["--adopt-sessions"], {});

    expect(actualAdopting).toEqual(expectedAdopting);
    expect(actualMisplaced.kind === "reply" ? actualMisplaced.reply.exitCode : 0).toBe(
      expectedExitCode,
    );
  });

  it("reads the port from the environment, and --port wins over it", () => {
    const environment = { FLEX_PATCHBAY_PORT: "4300" };

    const expectedFromEnvironment = {
      kind: "start",
      port: 4300,
      shouldOpen: true,
      mode: "background",
    };
    const expectedFromFlag = { kind: "start", port: 4400, shouldOpen: false, mode: "background" };
    const actualFromEnvironment = parseCliCommand([], environment);
    const actualFromFlag = parseCliCommand(["--port=4400", "--no-open"], environment);

    expect(actualFromEnvironment).toEqual(expectedFromEnvironment);
    expect(actualFromFlag).toEqual(expectedFromFlag);
  });

  it("keeps the terminal attached with --foreground", () => {
    const argv = ["--foreground", "--no-open"];

    const expected = { kind: "start", port: 4180, shouldOpen: false, mode: "foreground" };
    const actual = parseCliCommand(argv, {});

    expect(actual).toEqual(expected);
  });

  it("reads the status, stop and autostart commands", () => {
    const expectedStatus = { kind: "status", port: 4180 };
    const expectedStop = { kind: "stop", port: 4199 };
    const expectedOn = { kind: "autostart", port: 4180, enabled: true };
    const expectedOff = { kind: "autostart", port: 4180, enabled: false };
    const actualStatus = parseCliCommand(["status"], {});
    const actualStop = parseCliCommand(["stop", "--port", "4199"], {});
    const actualOn = parseCliCommand(["autostart", "on"], {});
    const actualOff = parseCliCommand(["autostart", "off"], {});

    expect(actualStatus).toEqual(expectedStatus);
    expect(actualStop).toEqual(expectedStop);
    expect(actualOn).toEqual(expectedOn);
    expect(actualOff).toEqual(expectedOff);
  });

  it("reads the shortcut command with the port", () => {
    const expectedOn = { kind: "shortcut", port: 4199, enabled: true };
    const expectedOff = { kind: "shortcut", port: 4180, enabled: false };
    const actualOn = parseCliCommand(["shortcut", "on", "--port", "4199"], {});
    const actualOff = parseCliCommand(["shortcut", "off"], {});

    expect(actualOn).toEqual(expectedOn);
    expect(actualOff).toEqual(expectedOff);
  });

  it("reads the update commands", () => {
    const actualNow = parseCliCommand(["update", "--port", "4199"], {});
    const actualOn = parseCliCommand(["update", "auto", "on"], {});
    const actualOff = parseCliCommand(["update", "auto", "off"], {});

    expect(actualNow).toEqual({ kind: "update", port: 4199 });
    expect(actualOn).toEqual({ kind: "update auto", port: 4180, enabled: true });
    expect(actualOff).toEqual({ kind: "update auto", port: 4180, enabled: false });
  });

  it("refuses an unknown command, a bad switch value and a start flag on a command", () => {
    const expectedExitCode = 2;
    const actualReplies = [
      ["restart"],
      ["autostart", "maybe"],
      ["autostart"],
      ["stop", "--foreground"],
      ["shortcut"],
      ["shortcut", "on", "now"],
      ["shortcut", "off", "--foreground"],
      ["update", "now"],
      ["update", "auto"],
      ["update", "auto", "maybe"],
      ["update", "auto", "on", "now"],
      ["update", "--foreground"],
    ]
      .map((argv) => parseCliCommand(argv, {}))
      .map((command) => (command.kind === "reply" ? command.reply.exitCode : undefined));

    expect(actualReplies).toEqual(Array.from({ length: 12 }, () => expectedExitCode));
  });

  it("refuses a port that is not a whole number in range", () => {
    const argv = ["--port", "99999"];

    const expectedExitCode = 2;
    const expectedHint = "--port must be a whole number from 0 to 65535";
    const actual = parseCliCommand(argv, {});
    const actualReply = actual.kind === "reply" ? actual.reply : undefined;

    expect(actualReply?.exitCode).toBe(expectedExitCode);
    expect(actualReply?.text).toContain(expectedHint);
  });

  it("refuses an unknown option with a usage exit code", () => {
    const argv = ["--serve"];

    const expectedExitCode = 2;
    const expectedHint = 'Unknown option "--serve"';
    const actual = parseCliCommand(argv, {});
    const actualReply = actual.kind === "reply" ? actual.reply : undefined;

    expect(actualReply?.exitCode).toBe(expectedExitCode);
    expect(actualReply?.text).toContain(expectedHint);
  });
});

describe("flex-patchbay bin", () => {
  it("writes the version to stdout when run as a process", () => {
    const argv = [CLI_FILE, "--version"];

    const expected = `${packageVersion}\n`;
    const actual = execFileSync(process.execPath, argv, { encoding: "utf8" });

    expect(actual).toBe(expected);
  });

  it("writes an unknown option to stderr and exits with 2", () => {
    const argv = [CLI_FILE, "--serve"];

    const expectedStatus = 2;
    const expectedHasStderr = true;
    const actual = spawnSync(process.execPath, argv, { encoding: "utf8" });
    const actualHasStderr = actual.stderr.includes("Unknown option");

    expect(actual.status).toBe(expectedStatus);
    expect(actualHasStderr).toBe(expectedHasStderr);
  });

  it("starts the server in the foreground and prints its loopback address", async () => {
    const home = fileSystem.mkdtempSync(path.join(os.tmpdir(), "flex-patchbay-cli-"));
    const child = spawn(process.execPath, [CLI_FILE, "--foreground", "--port", "0", "--no-open"], {
      env: { ...process.env, FLEX_PATCHBAY_HOME: home, FLEX_PATCHBAY_PORT: undefined },
    });

    const banner = await new Promise<string>((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error(`no banner: ${output}`)), START_TIMEOUT_MS);

      child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString();

        if (output.includes("Press Ctrl+C")) {
          clearTimeout(timer);
          resolve(output);
        }
      });
    });

    const exited = once(child, "exit");
    child.kill();
    // why: on Linux kill only sends SIGTERM, and a folder removed while the server still writes into it fails with ENOTEMPTY
    await exited;
    fileSystem.rmSync(home, { recursive: true, force: true });

    const expectedAddress = /is running at http:\/\/127\.0\.0\.1:\d+/;
    const expectedFolder = `Settings folder: ${home}`;

    expect(banner).toMatch(expectedAddress);
    expect(banner).toContain(expectedFolder);
  });

  it("exits 0 on stop when nothing runs", async () => {
    const home = fileSystem.mkdtempSync(path.join(os.tmpdir(), "flex-patchbay-cli-"));
    const port = await findClosedPort();

    const actual = runCli(["stop", "--port", String(port)], home);
    fileSystem.rmSync(home, { recursive: true, force: true });

    const expectedStatus = 0;
    const expectedText = "not running";

    expect(actual.status).toBe(expectedStatus);
    expect(actual.stdout).toContain(expectedText);
  });

  it("starts in the background, reports its status, and stops leaving no process", async () => {
    const home = fileSystem.mkdtempSync(path.join(os.tmpdir(), "flex-patchbay-cli-"));
    const port = String(await findClosedPort());

    try {
      const started = runCli(["--no-open", "--port", port], home);
      const again = runCli(["--no-open", "--port", port], home);
      const status = runCli(["status"], home);
      const pid = readRecordedPid(home);
      const stopped = runCli(["stop"], home);
      const actualIsAlive = pid !== undefined && isProcessAlive(pid);

      const expectedStarted = "is running in the background at http://127.0.0.1:";
      const expectedAgain = "is already running";
      const expectedStatus = `Process: ${pid}`;
      const expectedStopped = "stopped.";

      expect(started.stdout).toContain(expectedStarted);
      expect(again.stdout).toContain(expectedAgain);
      expect(status.stdout).toContain(expectedStatus);
      expect(stopped.stdout).toContain(expectedStopped);
      expect(actualIsAlive).toBe(false);
    } finally {
      const leftover = readRecordedPid(home);

      if (leftover !== undefined && isProcessAlive(leftover)) {
        process.kill(leftover);
      }

      fileSystem.rmSync(home, { recursive: true, force: true });
    }
  }, 40_000);
});

function runCli(args: string[], home: string) {
  const result = spawnSync(process.execPath, [CLI_FILE, ...args], {
    encoding: "utf8",
    timeout: 20_000,
    env: { ...process.env, FLEX_PATCHBAY_HOME: home, FLEX_PATCHBAY_PORT: undefined },
  });

  return result;
}

async function findClosedPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;

  await new Promise((resolve) => server.close(resolve));

  return port;
}

function readRecordedPid(home: string): number | undefined {
  const file = path.join(home, "proxy.pid");
  const text = fileSystem.existsSync(file) ? fileSystem.readFileSync(file, "utf8") : undefined;
  const pid: number | undefined = text === undefined ? undefined : JSON.parse(text).pid;

  return pid;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}
