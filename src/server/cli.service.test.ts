import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Autostart, AutostartState } from "./autostart.contract.ts";
import {
  type CliServiceDependencies,
  checkBeforeForeground,
  printStatus,
  startInBackground,
  stopRunning,
} from "./cli.service.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import type { LaunchResult } from "./service.launch.ts";
import { createServiceLog } from "./service.log.ts";
import { readPidRecord, writePidRecord } from "./service.pid.ts";
import type { PortAnswer } from "./service.probe.ts";

const ADDRESS = "http://127.0.0.1:4180";
const OLD_PID = 3030;
const NEW_PID = 4040;

let directory: string;

beforeEach(async () => {
  directory = await createScratchFolder("cli");
});

afterEach(async () => {
  await removeScratchFolder(directory);
});

type Scenario = {
  answers: Map<number, PortAnswer>;
  ended: number[];
  opened: string[];
  launched: number[];
};

function patchbayAnswer(version: string, pid?: number): PortAnswer {
  const answer: PortAnswer = { kind: "patchbay", facts: { version, address: ADDRESS, pid } };

  return answer;
}

const OFF_AUTOSTART: Autostart = {
  read: async (): Promise<AutostartState> => ({ state: "off" }),
  enable: async () => ({ isOk: true, value: { state: "on" } }),
  disable: async () => ({ isOk: true, value: { state: "off" } }),
};

function createScenario(initial: Record<number, PortAnswer>) {
  const scenario: Scenario = {
    answers: new Map(Object.entries(initial).map(([port, answer]) => [Number(port), answer])),
    ended: [],
    opened: [],
    launched: [],
  };
  const dependencies: CliServiceDependencies = {
    settingsDirectory: directory,
    version: "0.9.0",
    probe: async (port) => scenario.answers.get(port) ?? { kind: "nothing" },
    launch: async (port): Promise<LaunchResult> => {
      scenario.launched.push(port);
      scenario.answers.set(port, patchbayAnswer("0.9.0", NEW_PID));

      return { isOk: true, address: `http://127.0.0.1:${port}`, pid: NEW_PID };
    },
    endProcess: (pid) => {
      scenario.ended.push(pid);

      for (const [port, answer] of scenario.answers) {
        if (answer.kind === "patchbay" && answer.facts.pid === pid) {
          scenario.answers.delete(port);
        }
      }
    },
    openPage: (address) => scenario.opened.push(address),
    autostart: OFF_AUTOSTART,
    shortcut: OFF_AUTOSTART,
    log: createServiceLog({ directory, readSecrets: async () => [] }),
    pause: async () => undefined,
  };
  const created = { scenario, dependencies };

  return created;
}

describe("startInBackground", () => {
  it("opens the page of a proxy of the same version and starts nothing", async () => {
    const { scenario, dependencies } = createScenario({ 4180: patchbayAnswer("0.9.0", NEW_PID) });

    const actual = await startInBackground(4180, true, dependencies);

    const expectedText = "already running";

    expect(actual.exitCode).toBe(0);
    expect(actual.text).toContain(expectedText);
    expect(scenario.opened).toEqual([ADDRESS]);
    expect(scenario.launched).toEqual([]);
  });

  it("restarts a proxy of another version on the installed one", async () => {
    const { scenario, dependencies } = createScenario({ 4180: patchbayAnswer("0.8.5", OLD_PID) });

    const actual = await startInBackground(4180, false, dependencies);

    const expectedText = "running in the background";

    expect(actual.exitCode).toBe(0);
    expect(actual.text).toContain(expectedText);
    expect(scenario.ended).toEqual([OLD_PID]);
    expect(scenario.launched).toEqual([4180]);
    expect(scenario.opened).toEqual([]);
  });

  it("does not end a proxy that reports no pid, and says how to stop it", async () => {
    const { scenario, dependencies } = createScenario({ 4180: patchbayAnswer("0.8.0") });

    const actual = await startInBackground(4180, true, dependencies);

    const expectedText = "Ctrl+C";

    expect(actual.exitCode).toBe(1);
    expect(actual.text).toContain(expectedText);
    expect(scenario.ended).toEqual([]);
    expect(scenario.launched).toEqual([]);
  });

  it("refuses a port another program holds and starts nothing", async () => {
    const { scenario, dependencies } = createScenario({ 4180: { kind: "other" } });

    const actual = await startInBackground(4180, true, dependencies);

    const expectedText = "already in use by another program";

    expect(actual.exitCode).toBe(1);
    expect(actual.text).toContain(expectedText);
    expect(scenario.launched).toEqual([]);
  });

  it("finds the proxy its record names even when another port is asked", async () => {
    const { scenario, dependencies } = createScenario({ 4199: patchbayAnswer("0.9.0", NEW_PID) });
    await writePidRecord(directory, {
      pid: NEW_PID,
      port: 4199,
      version: "0.9.0",
      mode: "service",
      startedAt: "2026-11-26T10:00:00.000Z",
    });

    const actual = await startInBackground(4180, false, dependencies);

    const expectedText = "already running";

    expect(actual.text).toContain(expectedText);
    expect(scenario.launched).toEqual([]);
  });
});

describe("races and slow answers", () => {
  it("keeps the record and refuses to stop a proxy that answers too late", async () => {
    const { scenario, dependencies } = createScenario({ 4180: { kind: "silent" } });
    await writePidRecord(directory, {
      pid: NEW_PID,
      port: 4180,
      version: "0.9.0",
      mode: "service",
      startedAt: "2026-11-26T10:00:00.000Z",
    });

    const actual = await stopRunning(4180, dependencies);
    const actualRecord = await readPidRecord(directory);

    const expectedText = "did not answer in time";

    expect(actual.exitCode).toBe(1);
    expect(actual.text).toContain(expectedText);
    expect(scenario.ended).toEqual([]);
    expect(actualRecord?.pid).toBe(NEW_PID);
  });

  it("refuses --foreground while this folder's proxy runs", async () => {
    const { dependencies } = createScenario({ 4180: patchbayAnswer("0.9.0", NEW_PID) });

    const actualWithoutRecord = await checkBeforeForeground(4181, dependencies);
    await writePidRecord(directory, {
      pid: NEW_PID,
      port: 4180,
      version: "0.9.0",
      mode: "service",
      startedAt: "2026-11-26T10:00:00.000Z",
    });
    const actualWithRecord = await checkBeforeForeground(4181, dependencies);

    const expectedText = 'run "flex-patchbay stop" first';

    expect(actualWithoutRecord).toBeUndefined();
    expect(actualWithRecord?.exitCode).toBe(1);
    expect(actualWithRecord?.text).toContain(expectedText);
  });

  it("reuses the proxy a run started at the same moment when its own launch loses the port", async () => {
    const { scenario, dependencies } = createScenario({});
    const racing: CliServiceDependencies = {
      ...dependencies,
      launch: async (port) => {
        scenario.answers.set(port, patchbayAnswer("0.9.0", NEW_PID));

        return { isOk: false, reason: "port 4180 on 127.0.0.1 is already in use", fix: "retry" };
      },
    };

    const actual = await startInBackground(4180, false, racing);

    const expectedText = "already running";

    expect(actual.exitCode).toBe(0);
    expect(actual.text).toContain(expectedText);
  });
});

describe("stopRunning and printStatus", () => {
  it("ends the recorded proxy and removes its record", async () => {
    const { scenario, dependencies } = createScenario({ 4180: patchbayAnswer("0.9.0", NEW_PID) });
    await writePidRecord(directory, {
      pid: NEW_PID,
      port: 4180,
      version: "0.9.0",
      mode: "service",
      startedAt: "2026-11-26T10:00:00.000Z",
    });

    const actual = await stopRunning(4180, dependencies);
    const actualRecord = await readPidRecord(directory);

    expect(actual.exitCode).toBe(0);
    expect(scenario.ended).toEqual([NEW_PID]);
    expect(actualRecord).toBeUndefined();
  });

  it("removes a stale record and ends no process", async () => {
    const { scenario, dependencies } = createScenario({});
    await writePidRecord(directory, {
      pid: OLD_PID,
      port: 4180,
      version: "0.9.0",
      mode: "service",
      startedAt: "2026-11-26T10:00:00.000Z",
    });

    const actual = await stopRunning(4180, dependencies);
    const actualRecord = await readPidRecord(directory);

    const expectedText = "not running";

    expect(actual.exitCode).toBe(0);
    expect(actual.text).toContain(expectedText);
    expect(scenario.ended).toEqual([]);
    expect(actualRecord).toBeUndefined();
  });

  it("does not end a process whose pid does not match the answer on the port", async () => {
    const { scenario, dependencies } = createScenario({ 4180: patchbayAnswer("0.9.0", NEW_PID) });
    await writePidRecord(directory, {
      pid: OLD_PID,
      port: 4180,
      version: "0.9.0",
      mode: "service",
      startedAt: "2026-11-26T10:00:00.000Z",
    });

    await stopRunning(4180, dependencies);

    expect(scenario.ended).toEqual([NEW_PID]);
    expect(scenario.ended).not.toContain(OLD_PID);
  });

  it("prints the running proxy with its autostart state", async () => {
    const { dependencies } = createScenario({ 4180: patchbayAnswer("0.9.0", NEW_PID) });

    const actual = await printStatus(4180, dependencies);

    const expectedLines = [
      `Process: ${NEW_PID}`,
      "Start with the system: off",
      "App shortcut: off",
    ];

    for (const line of expectedLines) {
      expect(actual.text).toContain(line);
    }
  });
});
