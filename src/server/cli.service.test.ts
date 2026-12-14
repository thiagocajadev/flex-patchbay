import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Autostart, AutostartState } from "./autostart.contract.ts";
import {
  type CliServiceDependencies,
  checkBeforeForeground,
  printStatus,
  startInBackground,
  stopRunning,
  switchAutomaticUpdates,
  switchSystemEntry,
  updateNow,
} from "./cli.service.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import type { LaunchResult } from "./service.launch.ts";
import { createServiceLog } from "./service.log.ts";
import { readPidRecord, writePidRecord } from "./service.pid.ts";
import type { PortAnswer } from "./service.probe.ts";
import { createShortcutOfferStore } from "./shortcut.offer.ts";
import { createUpdateChoicesStore } from "./update.choices.ts";
import type { UpdateRequestAnswer } from "./update.client.ts";
import { createUpdateRecord } from "./update.record.ts";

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
    openPage: async (address) => {
      scenario.opened.push(address);
    },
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

  it("refuses a port another user's flex-patchbay holds, and opens and stops nothing", async () => {
    const { scenario, dependencies } = createScenario({ 4180: { kind: "foreign" } });

    const actualStart = await startInBackground(4180, true, dependencies);
    const actualForeground = await checkBeforeForeground(4180, dependencies);
    const actualStatus = await printStatus(4180, dependencies);
    const actualStop = await stopRunning(4180, dependencies);

    const expectedRefusal = "does not accept this user's access token";
    const expectedFix = "--port <number>";
    const expectedStatus = "flex-patchbay is not running (another user's flex-patchbay";

    expect(actualStart.exitCode).toBe(1);
    expect(actualStart.text).toContain(expectedRefusal);
    expect(actualStart.text).toContain(expectedFix);
    expect(actualForeground?.exitCode).toBe(1);
    expect(actualForeground?.text).toContain(expectedRefusal);
    expect(actualStatus.text).toContain(expectedStatus);
    expect(actualStop.exitCode).toBe(0);
    expect(scenario.launched).toEqual([]);
    expect(scenario.opened).toEqual([]);
    expect(scenario.ended).toEqual([]);
  });

  it("keeps its record when the recorded port refuses this user's token, as with a locked keychain", async () => {
    const { scenario, dependencies } = createScenario({ 4180: { kind: "foreign" } });
    await writePidRecord(directory, {
      pid: NEW_PID,
      port: 4180,
      version: "0.9.0",
      mode: "service",
      startedAt: "2026-11-26T10:00:00.000Z",
    });

    const actual = await startInBackground(4181, true, dependencies);
    const actualRecord = await readPidRecord(directory);

    const expectedText = "port 4180 on 127.0.0.1 is taken by a flex-patchbay";

    expect(actual.text).toContain(expectedText);
    expect(actualRecord?.pid).toBe(NEW_PID);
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

  it("prints the stop an update left when no proxy answers", async () => {
    const { dependencies } = createScenario({});
    const fix = `run "npm i -g flex-patchbay@0.17.1", then "flex-patchbay"`;
    await createUpdateRecord(directory).rememberStopped({
      at: "2026-12-13T11:00:00.000Z",
      version: "0.18.0",
      reason: "0.17.1 did not start",
      fix,
    });

    const actual = await printStatus(4180, dependencies);

    const expectedLines = [
      "flex-patchbay is not running.",
      "The update to 0.18.0 left it stopped (2026-12-13T11:00:00.000Z): 0.17.1 did not start",
      `Fix: ${fix}`,
    ];

    expect(actual.text.split("\n")).toEqual(expectedLines);
  });
});

describe("switchSystemEntry", () => {
  it("answers the page's shortcut offer and notes a desktop it could not write", async () => {
    const { dependencies } = createScenario({});
    const shortcut: Autostart = {
      ...OFF_AUTOSTART,
      enable: async () => ({
        isOk: true,
        value: { state: "on" },
        desktopFailure: "the desktop shortcut could not be written (denied)",
      }),
    };

    const actual = await switchSystemEntry("shortcut", true, { ...dependencies, shortcut });
    const actualOffer = await createShortcutOfferStore(directory).read();

    const expectedText =
      "App shortcut: on\nNote: the desktop shortcut could not be written (denied).";

    expect(actual).toEqual({ exitCode: 0, text: expectedText });
    expect(actualOffer).toBe("answered");
  });

  it("leaves the shortcut offer open when only Start with the system changes", async () => {
    const { dependencies } = createScenario({});

    await switchSystemEntry("autostart", true, dependencies);
    const actualOffer = await createShortcutOfferStore(directory).read();

    expect(actualOffer).toBe("open");
  });
});

describe("updateNow", () => {
  it("starts the proxy when none runs, asks it to update and returns at once", async () => {
    const { scenario, dependencies } = createScenario({});
    const asked: string[] = [];

    const actual = await updateNow(4180, {
      ...dependencies,
      askUpdate: async (address) => {
        asked.push(address);

        return { kind: "accepted", version: "0.10.0" };
      },
    });

    expect(actual.exitCode).toBe(0);
    expect(actual.text).toContain("Updating flex-patchbay 0.9.0 to 0.10.0");
    expect(scenario.launched).toEqual([4180]);
    expect(scenario.opened).toEqual([]);
    expect(asked).toEqual([ADDRESS]);
  });

  it.each([
    ["verified", false, ""],
    ["missing", true, "it was published without provenance"],
    ["mismatch", true, "its provenance names another repository or workflow"],
    [undefined, true, "its provenance is still being checked"],
  ] as const)(
    "warns when %s provenance does not show the release workflow built it",
    async (provenance, isWarned, detail) => {
      const { dependencies } = createScenario({});

      const actual = await updateNow(4180, {
        ...dependencies,
        askUpdate: async () => ({
          kind: "accepted",
          version: "0.10.0",
          ...(provenance === undefined ? {} : { provenance }),
        }),
      });
      const actualWarned = actual.text.includes("Warning: 0.10.0 is not verified");

      expect(actual.exitCode).toBe(0);
      expect(actualWarned).toBe(isWarned);
      expect(actual.text).toContain(detail);
    },
  );

  it.each([
    [
      "nothing to install",
      {
        kind: "refused",
        status: 409,
        title: "There is no update to install",
        detail: "0.9.0 is the latest",
      },
      0,
      "There is no update to install",
    ],
    [
      "an npm link",
      {
        kind: "refused",
        status: 503,
        title: "This install does not update itself",
        detail: "",
        reason: "linked",
      },
      1,
      "git pull and npm run build",
    ],
    ["a proxy that cannot be asked", { kind: "unreachable", reason: "timeout" }, 1, "timeout"],
  ])("reports %s", async (_label, answer, expectedExit, expectedText) => {
    const { dependencies } = createScenario({ 4180: patchbayAnswer("0.9.0", NEW_PID) });

    const actual = await updateNow(4180, {
      ...dependencies,
      askUpdate: async () => answer as UpdateRequestAnswer,
    });

    expect(actual.exitCode).toBe(expectedExit);
    expect(actual.text).toContain(expectedText);
  });
});

describe("switchAutomaticUpdates", () => {
  it("saves the choice even while no proxy runs, and ends the page's offer", async () => {
    const { dependencies } = createScenario({});
    const updateChoices = createUpdateChoicesStore(directory, {});

    const actual = await switchAutomaticUpdates(true, { ...dependencies, updateChoices });
    const actualChoices = await updateChoices.read();

    expect(actual.exitCode).toBe(0);
    expect(actual.text).toContain("72 h");
    expect(actualChoices.isAutomatic).toBe(true);
    expect(actualChoices.offer).toBe("answered");
  });

  it("notes that nothing is found while the check is off", async () => {
    const { dependencies } = createScenario({});
    const updateChoices = createUpdateChoicesStore(directory, {
      FLEX_PATCHBAY_UPDATE_CHECK: "off",
    });

    const actual = await switchAutomaticUpdates(true, { ...dependencies, updateChoices });

    expect(actual.text).toContain("FLEX_PATCHBAY_UPDATE_CHECK=off");
  });
});
