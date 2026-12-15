import { describe, expect, it } from "vitest";
import type { ApiResult, ServerFacts, UpdateFacts } from "@/api/api.contract.ts";
import { buildUpdateView, judgeUpdateAnswer, type UpdateWatch } from "./status.update.view.ts";

const NOW_MS = Date.parse("2026-12-13T12:00:00.000Z");
const LATEST: NonNullable<UpdateFacts["latest"]> = {
  version: "0.18.0",
  publishedAt: "2026-12-10T12:00:00.000Z",
  soakEndsAt: "2026-12-13T12:00:00.000Z",
};
const BASE: UpdateFacts = {
  current: "0.17.1",
  latest: LATEST,
  soakHours: 72,
  state: "available",
  isAutomatic: false,
  isCheckOn: true,
  offer: "answered",
  checkedAt: "2026-12-13T11:00:00.000Z",
};
const WATCH: UpdateWatch = { oldPid: 100, oldVersion: "0.17.1", target: "0.18.0" };
const SERVER: ServerFacts = {
  version: "0.17.1",
  address: "http://127.0.0.1:4180",
  settingsDirectory: "C:\\flex",
  pid: 100,
  update: { ...BASE, state: "waiting", reason: "busy" },
};

function answerWith(facts: Partial<ServerFacts>): ApiResult<ServerFacts> {
  const answer: ApiResult<ServerFacts> = { isOk: true, value: { ...SERVER, ...facts } };

  return answer;
}

function failWith(status: number): ApiResult<ServerFacts> {
  const failed: ApiResult<ServerFacts> = {
    isOk: false,
    problem: { status, title: "x", detail: "" },
  };

  return failed;
}

describe("buildUpdateView", () => {
  it("offers a newer version with its age and its release notes", () => {
    const actual = buildUpdateView(BASE, "en", NOW_MS);

    expect(actual.summary).toEqual({
      key: "update.available",
      params: expect.objectContaining({ version: "0.18.0", age: "3 days ago" }),
    });
    expect(actual.canUpdate).toBe(true);
    expect(actual.releaseNotesUrl).toBe(
      "https://github.com/thiagocajadev/flex-patchbay/releases/tag/v0.18.0",
    );
  });

  it("says the age in hours under a day, in the page's language", () => {
    const update = {
      ...BASE,
      latest: {
        version: "0.18.0",
        publishedAt: "2026-12-13T07:00:00.000Z",
        soakEndsAt: "2026-12-16T07:00:00.000Z",
      },
    };

    const actual = buildUpdateView(update, "pt-BR", NOW_MS).summary.params.age;

    expect(actual).toBe("há 5 horas");
  });

  it.each([
    ["current", { state: "current" as const }, "update.current", false],
    [
      "a soak in automatic mode",
      { state: "waiting" as const, reason: "soak" as const },
      "update.waitingSoak",
      true,
    ],
    [
      "requests in flight",
      { state: "waiting" as const, reason: "busy" as const },
      "update.waitingBusy",
      false,
    ],
    ["an install", { state: "installing" as const }, "update.installing", false],
    ["a failed version", { state: "failed" as const }, "update.failed", true],
    ["a new major", { reason: "major" as const }, "update.availableMajor", true],
    [
      "a version automatic mode refuses for its provenance",
      { reason: "provenance" as const },
      "update.availableUnverified",
      true,
    ],
    [
      "an npm link",
      { state: "unavailable" as const, reason: "linked" as const },
      "update.unavailableLinked",
      false,
    ],
    [
      "a terminal run",
      { state: "unavailable" as const, reason: "foreground" as const },
      "update.unavailableForeground",
      false,
    ],
  ])("reads %s", (_label, change, expectedKey, expectedCanUpdate) => {
    const actual = buildUpdateView({ ...BASE, ...change }, "en", NOW_MS);

    expect(actual.summary.key).toBe(expectedKey);
    expect(actual.canUpdate).toBe(expectedCanUpdate);
  });

  it("gives the install command when the install is not global, and offers only the check switch", () => {
    const actual = buildUpdateView(
      { ...BASE, state: "unavailable", reason: "not-global" },
      "en",
      NOW_MS,
    );

    expect(actual.installCommand).toBe("npm i -g flex-patchbay");
    expect(actual.switches).toEqual(["check"]);
  });

  it("offers no automatic switch when the install cannot update itself", () => {
    const actualLinked = buildUpdateView(
      { ...BASE, state: "unavailable", reason: "linked" },
      "en",
      NOW_MS,
    );
    const actualForeground = buildUpdateView(
      { ...BASE, state: "unavailable", reason: "foreground" },
      "en",
      NOW_MS,
    );
    const actualGlobal = buildUpdateView(BASE, "en", NOW_MS);

    expect(actualLinked.switches).toEqual(["check"]);
    expect(actualForeground.switches).toEqual(["check"]);
    expect(actualGlobal.switches).toEqual(["automatic", "check"]);
  });

  it("links release notes only while a newer version is in play", () => {
    const actualCurrent = buildUpdateView({ ...BASE, state: "current" }, "en", NOW_MS);
    const actualLinked = buildUpdateView(
      { ...BASE, state: "unavailable", reason: "linked" },
      "en",
      NOW_MS,
    );

    expect(actualCurrent.releaseNotesUrl).toBeUndefined();
    expect(actualLinked.releaseNotesUrl).toBeUndefined();
  });

  it("words the soak end and its hours as the server sends them", () => {
    const update: UpdateFacts = {
      ...BASE,
      state: "waiting",
      reason: "soak",
      soakHours: 48,
      latest: {
        version: "0.18.0",
        publishedAt: "2026-12-12T12:00:00.000Z",
        soakEndsAt: "2026-12-14T12:00:00.000Z",
      },
    };

    const actual = buildUpdateView(update, "en", NOW_MS).summary.params;

    const expectedDate = new Date("2026-12-14T12:00:00.000Z").toLocaleString("en", {
      dateStyle: "medium",
      timeStyle: "short",
    });

    expect(actual).toEqual(expect.objectContaining({ date: expectedDate, hours: 48 }));
  });

  it.each([
    ["verified", "update.provenanceVerified", false],
    ["missing", "update.provenanceMissing", true],
    ["mismatch", "update.provenanceMismatch", true],
    ["unchecked", "update.provenanceUnchecked", true],
  ] as const)("reads the provenance %s", (verdict, expectedKey, expectedUnverified) => {
    const update: UpdateFacts = {
      ...BASE,
      latest: {
        ...LATEST,
        provenance: verdict,
      },
    };

    const actual = buildUpdateView(update, "en", NOW_MS);

    expect(actual.provenanceKey).toBe(expectedKey);
    expect(actual.isUnverified).toBe(expectedUnverified);
  });

  it("says nothing of provenance while it is checked, or when no newer version is in play", () => {
    const actualChecking = buildUpdateView(BASE, "en", NOW_MS);
    const actualCurrent = buildUpdateView(
      {
        ...BASE,
        state: "current",
        latest: {
          ...LATEST,
          provenance: "missing",
        },
      },
      "en",
      NOW_MS,
    );

    expect(actualChecking.provenanceKey).toBeUndefined();
    expect(actualChecking.isUnverified).toBe(false);
    expect(actualCurrent.provenanceKey).toBeUndefined();
  });

  it("shows the stop an update left, with its date, version and reason", () => {
    const update: UpdateFacts = {
      ...BASE,
      state: "current",
      stopped: {
        at: "2026-12-13T11:00:00.000Z",
        version: "0.18.0",
        reason: "0.17.1 did not start",
        fix: `run "npm i -g flex-patchbay@0.17.1", then "flex-patchbay"`,
      },
    };

    const actual = buildUpdateView(update, "en", NOW_MS).stopped;
    const actualNone = buildUpdateView(BASE, "en", NOW_MS).stopped;

    expect(actual).toEqual({
      key: "update.stoppedDetail",
      params: expect.objectContaining({ version: "0.18.0", reason: "0.17.1 did not start" }),
    });
    expect(actualNone).toBeUndefined();
  });

  it("says the check is off when no version is known", () => {
    const update: UpdateFacts = { ...BASE, latest: undefined, state: "current", isCheckOn: false };

    const actual = buildUpdateView(update, "en", NOW_MS).summary.key;

    expect(actual).toBe("update.checkOff");
  });
});

describe("judgeUpdateAnswer", () => {
  it("waits while the old proxy waits for requests or installs", () => {
    const actual = judgeUpdateAnswer(WATCH, answerWith({}), NOW_MS);

    expect(actual).toEqual({ outcome: "waiting", watch: WATCH });
  });

  it("notes when the proxy goes quiet and keeps waiting", () => {
    const actual = judgeUpdateAnswer(WATCH, failWith(0), NOW_MS);

    expect(actual).toEqual({ outcome: "waiting", watch: { ...WATCH, downSinceMs: NOW_MS } });
  });

  it.each([
    ["a new pid on the target version", answerWith({ pid: 200, version: "0.18.0" }), "updated"],
    ["a new pid on the old version", answerWith({ pid: 200, version: "0.17.1" }), "rolled-back"],
    [
      "the old pid that stopped waiting",
      answerWith({ update: { ...BASE, state: "available" } }),
      "not-started",
    ],
  ])("reads %s", (_label, answer, expected) => {
    const actual = judgeUpdateAnswer(WATCH, answer, NOW_MS).outcome;

    expect(actual).toBe(expected);
  });

  it("reads the old pid after a quiet spell as a proxy that took its port back", () => {
    const quiet = { ...WATCH, downSinceMs: NOW_MS - 5000 };

    const actual = judgeUpdateAnswer(quiet, answerWith({}), NOW_MS).outcome;

    expect(actual).toBe("not-started");
  });

  it("reloads when the new proxy does not know this page's session", () => {
    const quiet = { ...WATCH, downSinceMs: NOW_MS - 5000 };

    const actual = judgeUpdateAnswer(quiet, failWith(401), NOW_MS).outcome;

    expect(actual).toBe("updated");
  });

  it("gives up 6 minutes after the proxy went quiet", () => {
    const quiet = { ...WATCH, downSinceMs: NOW_MS - 6 * 60_000 - 1 };

    const actual = judgeUpdateAnswer(quiet, failWith(0), NOW_MS);

    expect(actual).toEqual({ outcome: "timed-out", fix: "npm i -g flex-patchbay@0.17.1" });
  });
});
