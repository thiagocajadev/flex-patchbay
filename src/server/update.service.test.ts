import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstallKind } from "./install.detect.ts";
import type { ServiceLog, ServiceLogEvent } from "./service.log.ts";
import type { UpdateChoices, UpdateChoicesStore } from "./update.choices.ts";
import type { FailedUpdate, PublishedVersion } from "./update.policy.ts";
import type { UpdateRecord } from "./update.record.ts";
import type { RegistryAnswer } from "./update.registry.ts";
import { createUpdateService, type UpdateServiceOptions } from "./update.service.ts";

const NOW = new Date("2026-12-13T12:00:00.000Z");
const FOUR_DAYS_AGO = "2026-12-09T12:00:00.000Z";
const ONE_DAY_AGO = "2026-12-12T12:00:00.000Z";
const FIRST_CHECK_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;

type Fixture = {
  choices?: Partial<UpdateChoices>;
  latest?: PublishedVersion;
  answers?: RegistryAnswer[];
  install?: InstallKind;
  failed?: FailedUpdate;
  inFlight?: number[];
  isHandedOff?: boolean;
  mode?: "service" | "foreground";
};

function createFixture(fixture: Fixture) {
  const choices: UpdateChoices = {
    offer: "open",
    isAutomatic: false,
    isCheckOn: true,
    isCheckSetByEnvironment: false,
    ...fixture.choices,
  };
  let failed = fixture.failed;
  const handOffs: string[] = [];
  const lines: { event: ServiceLogEvent; message: string }[] = [];
  const announced: (string | undefined)[] = [];
  const inFlight = [...(fixture.inFlight ?? [])];
  const answers = [...(fixture.answers ?? [])];
  let registryCalls = 0;
  const choiceStore: UpdateChoicesStore = {
    read: async () => ({ ...choices }),
    answerOffer: async () => {
      choices.offer = "answered";

      return { isOk: true, value: undefined };
    },
    save: async (change) => {
      choices.offer = "answered";
      choices.isAutomatic = change.automatic ?? choices.isAutomatic;
      choices.isCheckOn = change.check ?? choices.isCheckOn;

      return { isOk: true, value: undefined };
    },
  };
  const record: UpdateRecord = {
    readFailure: async () => failed,
    rememberFailure: async (failure) => {
      failed = failure;

      return { isOk: true, value: undefined };
    },
    clearFailure: async () => {
      failed = undefined;

      return { isOk: true, value: undefined };
    },
  };
  const log: ServiceLog = {
    write: async (event, message) => {
      lines.push({ event, message });
    },
  };
  const options: UpdateServiceOptions = {
    version: "0.17.1",
    mode: fixture.mode ?? "service",
    findInstall: async () => fixture.install ?? "global",
    choices: choiceStore,
    record,
    findLatest: async () => {
      registryCalls += 1;
      const answer: RegistryAnswer = answers.shift() ?? {
        isOk: true,
        latest: fixture.latest ?? publish("0.18.0"),
      };

      return answer;
    },
    countInFlight: () => (inFlight.length > 1 ? (inFlight.shift() ?? 0) : (inFlight[0] ?? 0)),
    handOff: async (version) => {
      handOffs.push(version);

      return fixture.isHandedOff ?? true;
    },
    log,
    onLatestChange: (available) => {
      announced.push(available);
    },
    now: () => new Date(),
  };
  const service = createUpdateService(options);
  const fake = {
    service,
    handOffs,
    lines,
    announced,
    countRegistryCalls: () => registryCalls,
  };

  return fake;
}

function publish(version: string, publishedAt = FOUR_DAYS_AGO) {
  const published: PublishedVersion = { version, publishedAt, isDeprecated: false };

  return published;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

async function startAndCheck(fake: ReturnType<typeof createFixture>): Promise<void> {
  fake.service.start();
  await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS);
}

describe("update service", () => {
  it("starts current, with automatic updates off, the check on and the offer open", async () => {
    const fake = createFixture({});

    const actual = await fake.service.read();

    const expected = {
      current: "0.17.1",
      state: "current",
      isAutomatic: false,
      isCheckOn: true,
      offer: "open",
    };

    expect(actual).toEqual(expected);
    expect(fake.countRegistryCalls()).toBe(0);
  });

  it("checks a minute after start, then reports the new version and tells the tray", async () => {
    const fake = createFixture({});

    await startAndCheck(fake);
    const actual = await fake.service.read();

    const expected = {
      current: "0.17.1",
      latest: { version: "0.18.0", publishedAt: FOUR_DAYS_AGO },
      state: "available",
      isAutomatic: false,
      isCheckOn: true,
      offer: "open",
      checkedAt: "2026-12-13T12:01:00.000Z",
    };

    expect(actual).toEqual(expected);
    expect(fake.announced).toEqual(["0.18.0"]);
    expect(fake.handOffs).toEqual([]);
  });

  it("checks at once after starting on a rollback, so it reports the failure", async () => {
    const fake = createFixture({
      failed: { version: "0.18.0", at: ONE_DAY_AGO, reason: "did not start" },
    });

    fake.service.start();
    await vi.advanceTimersByTimeAsync(1000);
    const actual = await fake.service.read();

    expect(fake.countRegistryCalls()).toBe(1);
    expect(actual.state).toBe("failed");
  });

  it("keeps one daily check after a soak check, so checks never multiply", async () => {
    const fake = createFixture({
      choices: { isAutomatic: true },
      latest: publish("0.18.0", ONE_DAY_AGO),
    });

    await startAndCheck(fake);
    await vi.advanceTimersByTimeAsync(2 * DAY_MS);
    const actualAfterSoak = fake.countRegistryCalls();
    await vi.advanceTimersByTimeAsync(DAY_MS);

    expect(actualAfterSoak).toBe(4);
    expect(fake.countRegistryCalls()).toBe(5);
  });

  it("checks at once when automatic updates are turned on", async () => {
    const fake = createFixture({});

    await fake.service.saveChoices({ automatic: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(fake.handOffs).toEqual(["0.18.0"]);
  });

  it("hands nothing off and logs no failure when the proxy stops while waiting", async () => {
    const fake = createFixture({ inFlight: [1, 1, 0] });

    await startAndCheck(fake);
    await fake.service.apply();
    fake.service.stop();
    await vi.advanceTimersByTimeAsync(5000);
    const actualEvents = fake.lines.map((line) => line.event);

    expect(fake.handOffs).toEqual([]);
    expect(actualEvents).not.toContain("update.failed");
  });

  it("checks again every 24 h", async () => {
    const fake = createFixture({});

    await startAndCheck(fake);
    await vi.advanceTimersByTimeAsync(DAY_MS);

    expect(fake.countRegistryCalls()).toBe(2);
  });

  it("does not call the registry while the check is off", async () => {
    const fake = createFixture({ choices: { isCheckOn: false } });

    await startAndCheck(fake);

    expect(fake.countRegistryCalls()).toBe(0);
  });

  it("installs on its own in automatic mode once the version is past 72 h", async () => {
    const fake = createFixture({ choices: { isAutomatic: true } });

    await startAndCheck(fake);

    expect(fake.handOffs).toEqual(["0.18.0"]);
  });

  it("waits for the soak in automatic mode, then installs when it ends", async () => {
    const fake = createFixture({
      choices: { isAutomatic: true },
      latest: publish("0.18.0", ONE_DAY_AGO),
    });

    await startAndCheck(fake);
    const actualWaiting = await fake.service.read();
    const actualBefore = [...fake.handOffs];
    await vi.advanceTimersByTimeAsync(2 * DAY_MS);

    expect(actualWaiting.state).toBe("waiting");
    expect(actualWaiting.reason).toBe("soak");
    expect(actualBefore).toEqual([]);
    expect(fake.handOffs).toEqual(["0.18.0"]);
  });

  it("does not retry automatically a version that failed here", async () => {
    const fake = createFixture({
      choices: { isAutomatic: true },
      failed: { version: "0.18.0", at: ONE_DAY_AGO, reason: "did not start" },
    });

    await startAndCheck(fake);
    const actual = await fake.service.read();

    expect(fake.handOffs).toEqual([]);
    expect(actual.state).toBe("failed");
  });

  it("never crosses a major on its own", async () => {
    const fake = createFixture({ choices: { isAutomatic: true }, latest: publish("1.0.0") });

    await startAndCheck(fake);

    expect(fake.handOffs).toEqual([]);
  });

  it("installs a version under 72 h at once on Update now", async () => {
    const fake = createFixture({ latest: publish("0.18.0", ONE_DAY_AGO) });

    await startAndCheck(fake);
    const actual = await fake.service.apply();
    await vi.advanceTimersByTimeAsync(0);

    expect(actual).toEqual({ isOk: true, version: "0.18.0" });
    expect(fake.handOffs).toEqual(["0.18.0"]);
  });

  it("asks the registry on Update now, before the first check and with the check off", async () => {
    const fake = createFixture({ choices: { isCheckOn: false } });

    const actual = await fake.service.apply();
    await vi.advanceTimersByTimeAsync(0);

    expect(actual).toEqual({ isOk: true, version: "0.18.0" });
    expect(fake.countRegistryCalls()).toBe(1);
    expect(fake.handOffs).toEqual(["0.18.0"]);
  });

  it("starts one update when the tray and the page click together", async () => {
    const fake = createFixture({});

    const [actualFirst, actualSecond] = await Promise.all([
      fake.service.apply(),
      fake.service.apply(),
    ]);
    await vi.advanceTimersByTimeAsync(0);

    expect(actualFirst).toEqual({ isOk: true, version: "0.18.0" });
    expect(actualSecond).toEqual({ isOk: false, refusal: "under-way" });
    expect(fake.handOffs).toEqual(["0.18.0"]);
  });

  it("refuses Update now and installs nothing when the registry does not answer", async () => {
    const fake = createFixture({
      answers: [
        { isOk: true, latest: publish("0.18.0") },
        { isOk: false, reason: "npm view did not answer: ETIMEDOUT" },
      ],
    });

    await startAndCheck(fake);
    const actual = await fake.service.apply();
    await vi.advanceTimersByTimeAsync(0);
    const actualFacts = await fake.service.read();

    expect(actual).toEqual({ isOk: false, refusal: "registry" });
    expect(fake.handOffs).toEqual([]);
    expect(actualFacts.state).toBe("available");
  });

  it("does not install on Update now a version deprecated since the last check", async () => {
    const fake = createFixture({
      answers: [
        { isOk: true, latest: publish("0.18.0") },
        { isOk: true, latest: { ...publish("0.18.0"), isDeprecated: true } },
      ],
    });

    await startAndCheck(fake);
    const actual = await fake.service.apply();

    expect(actual).toEqual({ isOk: false, refusal: "none" });
  });

  it("waits for the requests in flight before it switches", async () => {
    const fake = createFixture({ inFlight: [2, 1, 1, 0] });

    await startAndCheck(fake);
    await fake.service.apply();
    await vi.advanceTimersByTimeAsync(0);
    const actualWaiting = await fake.service.read();
    const actualBefore = [...fake.handOffs];
    await vi.advanceTimersByTimeAsync(5000);

    expect(actualWaiting.state).toBe("waiting");
    expect(actualWaiting.reason).toBe("busy");
    expect(actualBefore).toEqual([]);
    expect(fake.handOffs).toEqual(["0.18.0"]);
  });

  it("refuses a second update while one is under way, and one with nothing to install", async () => {
    const fake = createFixture({ inFlight: [1] });
    const current = createFixture({ latest: publish("0.17.1") });

    await startAndCheck(fake);
    await startAndCheck(current);
    await fake.service.apply();
    const actualAgain = await fake.service.apply();
    const actualNone = await current.service.apply();

    expect(actualAgain).toEqual({ isOk: false, refusal: "under-way" });
    expect(actualNone).toEqual({ isOk: false, refusal: "none" });
  });

  it.each([
    ["an npm link", { install: "linked" as const }, "linked"],
    ["a checkout or an npx cache", { install: "elsewhere" as const }, "not-global"],
    ["a terminal run", { mode: "foreground" as const }, "foreground"],
  ])("is unavailable for %s and installs nothing", async (_label, fixture, reason) => {
    const fake = createFixture({ ...fixture, choices: { isAutomatic: true } });

    await startAndCheck(fake);
    const actualFacts = await fake.service.read();
    const actualApply = await fake.service.apply();

    expect(actualFacts.state).toBe("unavailable");
    expect(actualFacts.reason).toBe(reason);
    expect(actualApply).toEqual({ isOk: false, refusal: "unavailable" });
    expect(fake.handOffs).toEqual([]);
  });

  it("keeps the last known version when the registry stops answering, with one log line", async () => {
    const down: RegistryAnswer = { isOk: false, reason: "npm view did not answer: ENOTFOUND" };
    const fake = createFixture({
      answers: [{ isOk: true, latest: publish("0.18.0") }, down, down],
    });

    await startAndCheck(fake);
    await vi.advanceTimersByTimeAsync(2 * DAY_MS);
    const actual = await fake.service.read();
    const actualFailures = fake.lines.filter((line) => line.message.includes("check failed"));

    expect(actual.latest?.version).toBe("0.18.0");
    expect(actual.state).toBe("available");
    expect(actualFailures).toHaveLength(1);
  });

  it("goes back to idle and logs it when the update process does not take over", async () => {
    const fake = createFixture({ isHandedOff: false });

    await startAndCheck(fake);
    await fake.service.apply();
    await vi.advanceTimersByTimeAsync(0);
    const actual = await fake.service.read();
    const actualEvents = fake.lines.map((line) => line.event);

    expect(actual.state).toBe("available");
    expect(actualEvents).toContain("update.failed");
  });

  it("saves the switches, ends the offer and checks at once when the check turns on", async () => {
    const fake = createFixture({ choices: { isCheckOn: false } });

    const actual = await fake.service.saveChoices({ automatic: true, check: true });
    await vi.advanceTimersByTimeAsync(0);

    const expected = { isAutomatic: true, isCheckOn: true, offer: "answered" };

    expect(actual.isOk ? actual.value : undefined).toMatchObject(expected);
    expect(fake.countRegistryCalls()).toBe(1);
  });
});
