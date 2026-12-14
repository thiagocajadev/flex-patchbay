import { describe, expect, it } from "vitest";
import {
  describeUpdate,
  judgeAutomaticUpdate,
  judgeManualUpdate,
  type PublishedVersion,
  parseStableVersion,
  type UpdateSituation,
} from "./update.policy.ts";

const NOW = new Date("2026-12-13T12:00:00.000Z");
const FOUR_DAYS_AGO = "2026-12-09T12:00:00.000Z";
const ONE_DAY_AGO = "2026-12-12T12:00:00.000Z";

function publish(version: string, publishedAt = FOUR_DAYS_AGO, isDeprecated = false) {
  const published: PublishedVersion = { version, publishedAt, isDeprecated };

  return published;
}

function situate(change: Partial<UpdateSituation>): UpdateSituation {
  const situation: UpdateSituation = {
    current: "0.17.1",
    latest: publish("0.18.0"),
    failed: undefined,
    isAutomatic: false,
    blocked: undefined,
    phase: "idle",
    now: NOW,
    ...change,
  };

  return situation;
}

describe("parseStableVersion", () => {
  it.each([
    ["0.17.1", [0, 17, 1]],
    ["10.0.22", [10, 0, 22]],
    ["1.0.0-beta.1", undefined],
    ["1.0.0+build", undefined],
    ["1.0", undefined],
    ["1.0.0 && calc", undefined],
    ["v1.0.0", undefined],
  ])("reads %s as %j", (version, expected) => {
    const actual = parseStableVersion(version);

    expect(actual).toEqual(expected);
  });
});

describe("judgeManualUpdate", () => {
  it.each([
    ["a newer patch", publish("0.17.2"), true],
    ["a newer minor published an hour ago", publish("0.18.0", NOW.toISOString()), true],
    ["a newer major", publish("1.0.0"), true],
    ["the same version", publish("0.17.1"), false],
    ["an older version", publish("0.16.9"), false],
    ["a deprecated version", publish("0.18.0", FOUR_DAYS_AGO, true), false],
    ["a prerelease", publish("0.18.0-rc.1"), false],
  ])("allows %s: %s", (_label, latest, expected) => {
    const actual = judgeManualUpdate("0.17.1", latest).isAllowed;

    expect(actual).toBe(expected);
  });

  it("compares numbers, not text", () => {
    const actual = judgeManualUpdate("0.9.0", publish("0.10.0")).isAllowed;

    expect(actual).toBe(true);
  });
});

describe("judgeAutomaticUpdate", () => {
  it.each([
    ["a minor past 72 h", situate({}), publish("0.18.0"), { isAllowed: true }],
    [
      "a minor under 72 h",
      situate({}),
      publish("0.18.0", ONE_DAY_AGO),
      { isAllowed: false, reason: "soak" },
    ],
    [
      "exactly 72 h after publish",
      situate({}),
      publish("0.18.0", "2026-12-10T12:00:00.000Z"),
      { isAllowed: true },
    ],
    ["a new major", situate({}), publish("1.0.0"), { isAllowed: false, reason: "major" }],
    [
      "a version that failed here",
      situate({ failed: { version: "0.18.0", at: ONE_DAY_AGO, reason: "did not start" } }),
      publish("0.18.0"),
      { isAllowed: false, reason: "failed-before" },
    ],
    [
      "a newer version than the one that failed",
      situate({ failed: { version: "0.18.0", at: ONE_DAY_AGO, reason: "did not start" } }),
      publish("0.18.1"),
      { isAllowed: true },
    ],
    [
      "a verified version",
      situate({ provenance: "verified" }),
      publish("0.18.0"),
      { isAllowed: true },
    ],
    [
      "a version without provenance, even before the soak ends",
      situate({ provenance: "missing" }),
      publish("0.18.0", ONE_DAY_AGO),
      { isAllowed: false, reason: "provenance" },
    ],
    [
      "a version built elsewhere",
      situate({ provenance: "mismatch" }),
      publish("0.18.0"),
      { isAllowed: false, reason: "provenance" },
    ],
    [
      "a version whose check could not run",
      situate({ provenance: "unchecked" }),
      publish("0.18.0"),
      { isAllowed: false, reason: "provenance" },
    ],
    [
      "a deprecated version",
      situate({}),
      publish("0.18.0", FOUR_DAYS_AGO, true),
      { isAllowed: false },
    ],
  ])("judges %s", (_label, situation, latest, expected) => {
    const actual = judgeAutomaticUpdate(situation, latest);

    expect(actual).toEqual(expected);
  });
});

describe("describeUpdate", () => {
  it.each([
    ["no version known yet", situate({ latest: undefined }), { state: "current" }],
    [
      "the running version is the latest",
      situate({ latest: publish("0.17.1") }),
      { state: "current" },
    ],
    ["a newer version, manual mode", situate({}), { state: "available" }],
    [
      "a new version under 72 h, automatic mode",
      situate({ isAutomatic: true, latest: publish("0.18.0", ONE_DAY_AGO) }),
      { state: "waiting", reason: "soak" },
    ],
    [
      "a new version under 72 h, manual mode",
      situate({ latest: publish("0.18.0", ONE_DAY_AGO) }),
      { state: "available", reason: "soak" },
    ],
    [
      "a new major, automatic mode",
      situate({ isAutomatic: true, latest: publish("1.0.0") }),
      { state: "available", reason: "major" },
    ],
    [
      "the latest version failed here",
      situate({ failed: { version: "0.18.0", at: ONE_DAY_AGO, reason: "did not start" } }),
      { state: "failed" },
    ],
    [
      "requests in flight",
      situate({ phase: "waiting-idle" }),
      { state: "waiting", reason: "busy" },
    ],
    ["an install under way", situate({ phase: "installing" }), { state: "installing" }],
    [
      "an npm link",
      situate({ blocked: "linked", phase: "installing" }),
      { state: "unavailable", reason: "linked" },
    ],
  ])("reads %s", (_label, situation, expected) => {
    const actual = describeUpdate(situation);

    expect(actual).toEqual(expected);
  });
});
