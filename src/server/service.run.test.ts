import fileSystem from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PageSessionRecord } from "./access.page.ts";
import { type Listening, type ListenOptions, listenApp } from "./app.server.ts";
import type { Autostart, AutostartChange, AutostartState } from "./autostart.contract.ts";
import { createMemoryCredentialStore, createMemoryKeychain } from "./secret.fixtures.ts";
import type { ServiceControl } from "./service.api.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import type { LaunchResult } from "./service.launch.ts";
import { createServiceLog, LOG_FILE_NAME } from "./service.log.ts";
import { readPidRecord } from "./service.pid.ts";
import {
  type RunningService,
  runService,
  type ServiceRunOptions,
  type UpdaterLaunch,
} from "./service.run.ts";
import type { Tray, TrayCommand } from "./tray.windows.ts";

const ANY_FREE_PORT = 0;
const OWN_PID = 4242;

let directory: string;
// why: one keychain per test, as the system keychain is one per machine, so a proxy that listens again opens the same vault
let keychain: ReturnType<typeof createMemoryKeychain>;
const running: RunningService[] = [];
const extraServers: Listening[] = [];

beforeEach(async () => {
  directory = await createScratchFolder("run");
  keychain = createMemoryKeychain();
});

afterEach(async () => {
  await Promise.all(
    running.splice(0).map((service) => (service.isOk ? service.stop() : undefined)),
  );
  await Promise.all(
    extraServers.splice(0).map((server) => (server.isOk ? server.close() : undefined)),
  );
  await removeScratchFolder(directory);
});

// why: the service hands the app the real Credential Manager, which a test must never reach
function listenInMemory(options: ListenOptions): Promise<Listening> {
  const listening = listenApp({
    ...options,
    environment: {},
    homeDirectory: path.join(directory, "home"),
    keychain,
    credentialStore: createMemoryCredentialStore(),
  });

  return listening;
}

function createSwitchableAutostart(initial: AutostartState, failure?: AutostartChange): Autostart {
  let current = initial;
  const change = async (next: AutostartState): Promise<AutostartChange> => {
    if (failure !== undefined) {
      return failure;
    }

    current = next;
    const changed: AutostartChange = { isOk: true, value: next };

    return changed;
  };
  const autostart: Autostart = {
    read: async () => current,
    enable: () => change({ state: "on" }),
    disable: () => change({ state: "off" }),
  };

  return autostart;
}

type FakeTray = Tray & {
  shown: string[];
  isClosed: boolean;
  send: (command: TrayCommand) => void;
};

function createFakeTrayStarter() {
  const trays: FakeTray[] = [];
  const startTray: ServiceRunOptions["startTray"] = ({ onCommand }) => {
    const tray: FakeTray = {
      shown: [],
      isClosed: false,
      send: onCommand,
      showAutostart: (state) => tray.shown.push(state),
      showUpdate: (version) => tray.shown.push(`update ${version ?? "none"}`),
      close: () => {
        tray.isClosed = true;
      },
    };
    trays.push(tray);

    return tray;
  };
  const starter = { startTray, trays };

  return starter;
}

function settle(): Promise<void> {
  const settled = new Promise<void>((resolve) => setTimeout(resolve, 50));

  return settled;
}

async function startTestService(overrides: Partial<ServiceRunOptions> = {}) {
  const opened: string[] = [];
  const stopped: boolean[] = [];
  const service = await runService({
    settingsDirectory: directory,
    version: "0.9.0",
    port: ANY_FREE_PORT,
    mode: "service",
    pid: OWN_PID,
    autostart: createSwitchableAutostart({ state: "off" }),
    log: createServiceLog({ directory, readSecrets: async () => [] }),
    openPage: (address) => opened.push(address),
    onStopped: () => stopped.push(true),
    listen: listenInMemory,
    ...overrides,
  });
  running.push(service);
  const started = { service, opened, stopped };

  return started;
}

describe("runService", () => {
  it("records its pid after the bind and removes it on stop", async () => {
    const { service, stopped } = await startTestService();

    if (!service.isOk) {
      throw new Error(service.reason);
    }

    const actualRecord = await readPidRecord(directory);
    await service.stop();
    const actualAfterStop = await readPidRecord(directory);
    const actualLog = await fileSystem.readFile(path.join(directory, LOG_FILE_NAME), "utf8");

    const expectedRecord = expect.objectContaining({
      pid: OWN_PID,
      port: Number(new URL(service.address).port),
      version: "0.9.0",
      mode: "service",
    });

    expect(actualRecord).toEqual(expectedRecord);
    expect(actualAfterStop).toBeUndefined();
    expect(stopped).toEqual([true]);
    expect(actualLog).toContain('"event":"service.start"');
    expect(actualLog).toContain('"event":"service.stop"');
  });

  it("writes no pid record and logs the reason when the port is taken", async () => {
    const taken = await listenInMemory({
      settingsDirectory: directory,
      version: "0.8.0",
      port: ANY_FREE_PORT,
    });
    extraServers.push(taken);

    if (!taken.isOk) {
      throw new Error(taken.reason);
    }

    const { service } = await startTestService({ port: Number(new URL(taken.address).port) });
    const actualRecord = await readPidRecord(directory);
    const actualLog = await fileSystem.readFile(path.join(directory, LOG_FILE_NAME), "utf8");

    const expectedReason = "already in use";

    expect(service.isOk).toBe(false);
    expect(service.isOk ? "" : service.reason).toContain(expectedReason);
    expect(actualRecord).toBeUndefined();
    expect(actualLog).toContain('"event":"service.failed"');
  });

  it("answers the tray menu: open, status, start with Windows and quit", async () => {
    const starter = createFakeTrayStarter();
    const { service, opened, stopped } = await startTestService({ startTray: starter.startTray });

    if (!service.isOk) {
      throw new Error(service.reason);
    }

    const tray = starter.trays[0] as FakeTray;
    tray.send("open");
    tray.send("status");
    tray.send("autostart on");
    await settle();
    tray.send("quit");
    await settle();
    const actualRecord = await readPidRecord(directory);

    const actualOpened = opened.map((target) => target.replace(/code=[\w-]+/, "code=<code>"));
    const actualCodes = new Set(opened.map((target) => new URL(target).searchParams.get("code")));

    const expectedOpened = [
      `${service.address}/?code=<code>`,
      `${service.address}/?code=<code>#/status`,
    ];
    const expectedCodeCount = 2;
    const expectedShown = ["off", "on"];

    expect(actualOpened).toEqual(expectedOpened);
    expect(actualCodes.size).toBe(expectedCodeCount);
    expect(tray.shown).toEqual(expectedShown);
    expect(tray.isClosed).toBe(true);
    expect(stopped).toEqual([true]);
    expect(actualRecord).toBeUndefined();
  });

  it("puts the tray check back when the system entry cannot change", async () => {
    const starter = createFakeTrayStarter();
    const failure: AutostartChange = { isOk: false, reason: "access denied", fix: "check reg.exe" };
    const { service } = await startTestService({
      startTray: starter.startTray,
      autostart: createSwitchableAutostart({ state: "off" }, failure),
    });

    if (!service.isOk) {
      throw new Error(service.reason);
    }

    const tray = starter.trays[0] as FakeTray;
    tray.send("autostart on");
    await settle();

    const expectedShown = ["off", "off"];

    expect(tray.shown).toEqual(expectedShown);
  });
});

describe("runService restart", () => {
  type Relaunch = { ports: number[]; wasPortFree: boolean[]; sessions: PageSessionRecord[][] };

  function isPortFree(port: number): Promise<boolean> {
    const probe = new Promise<boolean>((resolve) => {
      const server = net.createServer();

      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
    });

    return probe;
  }

  function createRelauncher(result: LaunchResult) {
    const seen: Relaunch = { ports: [], wasPortFree: [], sessions: [] };
    const relaunch = async (port: number, sessions: PageSessionRecord[]): Promise<LaunchResult> => {
      seen.ports.push(port);
      seen.sessions.push(sessions);
      seen.wasPortFree.push(await isPortFree(port));

      return result;
    };
    const relauncher = { relaunch, seen };

    return relauncher;
  }

  async function startRestartable(result: LaunchResult, mode: ServiceControl["mode"] = "service") {
    const starter = createFakeTrayStarter();
    const relauncher = createRelauncher(result);
    const controls: ServiceControl[] = [];
    const started = await startTestService({
      mode,
      startTray: starter.startTray,
      relaunch: relauncher.relaunch,
      listen: (options) => {
        if (options.service !== undefined) {
          controls.push(options.service);
        }

        return listenInMemory(options);
      },
    });

    if (!started.service.isOk) {
      throw new Error(started.service.reason);
    }

    const restartable = {
      ...started,
      address: started.service.address,
      starter,
      seen: relauncher.seen,
      control: controls[0] as ServiceControl,
    };

    return restartable;
  }

  // why: a failed restart closes, probes, listens again and writes two files, which can outlast a fixed pause on a busy machine
  async function waitUntil(isDone: () => boolean): Promise<void> {
    for (let waited = 0; waited < 5000 && !isDone(); waited += 20) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  async function readLog(): Promise<string> {
    const log = await fileSystem.readFile(path.join(directory, LOG_FILE_NAME), "utf8");

    return log;
  }

  it("frees the port before the successor starts, then stops once it is ready", async () => {
    const successor: LaunchResult = { isOk: true, address: "http://127.0.0.1:1", pid: 5151 };
    const { address, starter, seen, stopped } = await startRestartable(successor);
    const tray = starter.trays[0] as FakeTray;

    tray.send("restart");
    await waitUntil(() => stopped.length > 0);
    const actualRecord = await readPidRecord(directory);
    const actualLog = await readLog();

    const expectedPorts = [Number(new URL(address).port)];

    expect(seen.ports).toEqual(expectedPorts);
    expect(seen.wasPortFree).toEqual([true]);
    expect(tray.isClosed).toBe(true);
    expect(actualRecord).toBeUndefined();
    expect(stopped).toEqual([true]);
    expect(actualLog).toContain('"event":"service.restart"');
    expect(actualLog).toContain("pid 5151 took over");
  });

  it("starts one successor when the tray and the page ask together", async () => {
    const successor: LaunchResult = { isOk: true, address: "http://127.0.0.1:1", pid: 5151 };
    const { starter, seen, control, stopped } = await startRestartable(successor);

    control.restart?.();
    (starter.trays[0] as FakeTray).send("restart");
    control.restart?.();
    await waitUntil(() => stopped.length > 0);

    expect(seen.ports).toHaveLength(1);
  });

  it("takes the port back, with its record and tray, when the successor fails", async () => {
    const failed: LaunchResult = { isOk: false, reason: "the proxy stopped", fix: "see proxy.log" };
    const { address, starter, seen, stopped, control } = await startRestartable(failed);

    control.restart?.();
    await waitUntil(() => starter.trays.length === 2);
    const answer = await fetch(`${address}/api/server`);
    const answerBody = (await answer.json()) as { meta?: { action?: string } };
    const actualRecord = await readPidRecord(directory);
    const actualLog = await readLog();
    control.restart?.();
    await waitUntil(() => starter.trays.length === 3);

    const expectedAction = "access.check";
    const expectedRecord = expect.objectContaining({
      pid: OWN_PID,
      port: Number(new URL(address).port),
    });

    expect(answerBody.meta?.action).toBe(expectedAction);
    expect(actualRecord).toEqual(expectedRecord);
    expect(starter.trays).toHaveLength(3);
    expect((starter.trays[1] as FakeTray).isClosed).toBe(true);
    expect(stopped).toEqual([]);
    expect(seen.ports).toHaveLength(2);
    expect(actualLog).toContain("the restart did not start a new proxy: the proxy stopped");
  });

  it("takes the port back when starting the successor throws", async () => {
    const starter = createFakeTrayStarter();
    const controls: ServiceControl[] = [];
    const { service, stopped } = await startTestService({
      startTray: starter.startTray,
      relaunch: async () => {
        throw new Error("spawn node ENOENT");
      },
      listen: (options) => {
        if (options.service !== undefined) {
          controls.push(options.service);
        }

        return listenInMemory(options);
      },
    });

    if (!service.isOk) {
      throw new Error(service.reason);
    }

    controls[0]?.restart?.();
    await waitUntil(() => starter.trays.length === 2);
    const actualRecord = await readPidRecord(directory);
    const actualLog = await readLog();
    const actualFree = await isPortFree(Number(new URL(service.address).port));

    expect(actualRecord).toEqual(expect.objectContaining({ pid: OWN_PID }));
    expect(actualFree).toBe(false);
    expect(stopped).toEqual([]);
    expect(actualLog).toContain("the restart stopped: Error: spawn node ENOENT");
  });

  it("leaves the port free when a stop arrives while the successor starts and then fails", async () => {
    let finishLaunch: (result: LaunchResult) => void = () => undefined;
    let isLaunching = false;
    const controls: ServiceControl[] = [];
    const { service, stopped } = await startTestService({
      relaunch: () =>
        new Promise<LaunchResult>((resolve) => {
          finishLaunch = resolve;
          isLaunching = true;
        }),
      listen: (options) => {
        if (options.service !== undefined) {
          controls.push(options.service);
        }

        return listenInMemory(options);
      },
    });

    if (!service.isOk) {
      throw new Error(service.reason);
    }

    const port = Number(new URL(service.address).port);
    controls[0]?.restart?.();
    await waitUntil(() => isLaunching);
    await service.stop();
    finishLaunch({ isOk: false, reason: "the proxy stopped", fix: "see proxy.log" });
    await settle();
    const actualFree = await isPortFree(port);

    expect(actualFree).toBe(true);
    expect(stopped).toEqual([true]);
  });

  // why: the tray opens the page with a one-time code; following it once is what a browser does, and the cookie it sets is the page session
  async function signInFromTray(tray: FakeTray, opened: string[]): Promise<string> {
    tray.send("open");
    const entry = opened.at(-1) ?? "";
    const answer = await fetch(entry, { redirect: "manual" });
    const cookie = (answer.headers.get("set-cookie") ?? "").split(";").at(0) ?? "";

    return cookie;
  }

  it("hands the live page sessions to the successor, and keeps them when it fails", async () => {
    const failed: LaunchResult = { isOk: false, reason: "the proxy stopped", fix: "see proxy.log" };
    const { address, starter, seen, control, opened } = await startRestartable(failed);
    const cookie = await signInFromTray(starter.trays[0] as FakeTray, opened);
    const sessionId = cookie.split("=").at(1);

    control.restart?.();
    await waitUntil(() => starter.trays.length === 2);
    const afterRollback = await fetch(`${address}/api/server`, { headers: { cookie } });
    const cookieFromNewTray = await signInFromTray(starter.trays[1] as FakeTray, opened);

    const expectedStatus = 200;
    const expectedHanded = [sessionId];

    expect(cookie).toMatch(/^flex-patchbay-\d+=[\w-]{43}$/);
    expect(seen.sessions[0]?.map((record) => record.sessionId)).toEqual(expectedHanded);
    expect(afterRollback.status).toBe(expectedStatus);
    expect(cookieFromNewTray).toMatch(/^flex-patchbay-\d+=[\w-]{43}$/);
  });

  it("hands no session when the page never signed in", async () => {
    const successor: LaunchResult = { isOk: true, address: "http://127.0.0.1:1", pid: 5151 };
    const { seen, control, stopped } = await startRestartable(successor);

    control.restart?.();
    await waitUntil(() => stopped.length > 0);

    expect(seen.sessions).toEqual([[]]);
  });

  it("offers no restart to a proxy that runs in a terminal", async () => {
    const successor: LaunchResult = { isOk: true, address: "http://127.0.0.1:1", pid: 5151 };
    const { control, seen, stopped } = await startRestartable(successor, "foreground");

    (control.restart ?? (() => undefined))();
    await settle();

    expect(control.restart).toBeUndefined();
    expect(seen.ports).toEqual([]);
    expect(stopped).toEqual([]);
  });

  it("does not restart once a stop has begun", async () => {
    const successor: LaunchResult = { isOk: true, address: "http://127.0.0.1:1", pid: 5151 };
    const { service, seen, control } = await startRestartable(successor);

    if (!service.isOk) {
      throw new Error(service.reason);
    }

    const stopping = service.stop();
    control.restart?.();
    await stopping;
    await settle();

    expect(seen.ports).toEqual([]);
  });
});

describe("runService updates", () => {
  const LATEST = {
    version: "0.18.0",
    publishedAt: "2026-12-01T00:00:00.000Z",
    isDeprecated: false,
  };

  async function startUpdatable(handOff: LaunchResult) {
    const starter = createFakeTrayStarter();
    const launches: UpdaterLaunch[] = [];
    const controls: ServiceControl[] = [];
    const started = await startTestService({
      startTray: starter.startTray,
      listen: (options) => {
        if (options.service !== undefined) {
          controls.push(options.service);
        }

        return listenInMemory(options);
      },
      update: {
        environment: {},
        findInstall: async () => "global",
        findLatest: async () => ({ isOk: true, latest: LATEST }),
        verifyProvenance: async () => ({
          verdict: "verified",
          reason: "built by the release workflow",
        }),
        launchUpdater: async (launch) => {
          launches.push(launch);

          return handOff;
        },
      },
    });
    const updatable = { ...started, starter, launches, control: controls[0] as ServiceControl };

    return updatable;
  }

  async function waitFor(isDone: () => boolean): Promise<void> {
    for (let waited = 0; waited < 5000 && !isDone(); waited += 20) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  it("shows the new version in the tray and hands the port to the update process on click", async () => {
    const handOff: LaunchResult = { isOk: true, address: "http://127.0.0.1:1", pid: 6161 };
    const { starter, launches, control, stopped } = await startUpdatable(handOff);
    const tray = starter.trays[0] as FakeTray;

    await control.updates?.saveChoices({ check: true });
    await waitFor(() => tray.shown.includes("update 0.18.0"));
    tray.send("update");
    await waitFor(() => stopped.length > 0);

    const expectedLaunch = { version: "0.18.0", afterPid: OWN_PID, sessions: [] };

    expect(tray.shown).toContain("update 0.18.0");
    expect(launches[0]).toMatchObject(expectedLaunch);
    expect(stopped).toEqual([true]);
  });

  it("listens again, with its tray, when the update process does not start", async () => {
    const failed: LaunchResult = { isOk: false, reason: "the update process stopped", fix: "x" };
    const { starter, launches, control, stopped } = await startUpdatable(failed);
    const tray = starter.trays[0] as FakeTray;

    await control.updates?.saveChoices({ check: true });
    await waitFor(() => tray.shown.includes("update 0.18.0"));
    tray.send("update");
    await waitFor(() => starter.trays.length === 2);
    await settle();
    const actualFacts = await control.updates?.read();
    const actualLog = await fileSystem.readFile(path.join(directory, LOG_FILE_NAME), "utf8");

    expect(launches).toHaveLength(1);
    expect(stopped).toEqual([]);
    expect(actualFacts?.state).toBe("available");
    expect(actualLog).toContain('"event":"update.failed"');
  });
});
