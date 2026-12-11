import fileSystem from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Listening, type ListenOptions, listenApp } from "./app.server.ts";
import type { Autostart, AutostartChange, AutostartState } from "./autostart.contract.ts";
import { createMemoryKeychain } from "./secret.fixtures.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import { createServiceLog, LOG_FILE_NAME } from "./service.log.ts";
import { readPidRecord } from "./service.pid.ts";
import { type RunningService, runService, type ServiceRunOptions } from "./service.run.ts";
import type { Tray, TrayCommand } from "./tray.windows.ts";

const ANY_FREE_PORT = 0;
const OWN_PID = 4242;

let directory: string;
const running: RunningService[] = [];
const extraServers: Listening[] = [];

beforeEach(async () => {
  directory = await createScratchFolder("run");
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

function listenInMemory(options: ListenOptions): Promise<Listening> {
  const listening = listenApp({
    ...options,
    environment: {},
    homeDirectory: path.join(directory, "home"),
    keychain: createMemoryKeychain(),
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
