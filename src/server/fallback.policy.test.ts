import { describe, expect, it } from "vitest";
import {
  type ChainEntry,
  classifyFailure,
  createCooldownTracker,
  decideNextStep,
  type FailedAttempt,
  type UpstreamFailure,
} from "./fallback.policy.ts";

const NOW = Date.parse("2026-11-21T12:00:00Z");
const ZAI_LLAMA: ChainEntry = { provider: "zai", model: "llama-3.3-70b-versatile" };
const ZAI_QWEN: ChainEntry = { provider: "zai", model: "qwen/qwen3-32b" };

function firstAttempt(failure: UpstreamFailure): FailedAttempt {
  const failed: FailedAttempt = { failure, attempt: 1, isStreamCommitted: false, now: NOW };

  return failed;
}

function createFakeClock(start: number): { clock: () => number; advance: (ms: number) => void } {
  let current = start;

  const fakeClock = {
    clock: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };

  return fakeClock;
}

describe("classifyFailure", () => {
  it.each([
    [{ kind: "http", status: 429 }, "rate_limited"],
    [{ kind: "http", status: 402 }, "billing"],
    [{ kind: "http", status: 401 }, "auth"],
    [{ kind: "http", status: 403 }, "auth"],
    [{ kind: "http", status: 404 }, "model_not_found"],
    [{ kind: "http", status: 500 }, "server"],
    [{ kind: "http", status: 502 }, "server"],
    [{ kind: "http", status: 503 }, "server"],
    [{ kind: "http", status: 504 }, "server"],
    [{ kind: "http", status: 529 }, "server"],
    [{ kind: "http", status: 400 }, "invalid_request"],
    [{ kind: "http", status: 413 }, "invalid_request"],
    [{ kind: "http", status: 422 }, "invalid_request"],
    [{ kind: "http", status: 408 }, "network"],
    [{ kind: "network", code: "ECONNRESET" }, "network"],
    [{ kind: "timeout" }, "network"],
    [{ kind: "cancelled" }, "cancelled"],
  ] as const)("classifies %j as %s", (failure, expectedClass) => {
    const expected = expectedClass;
    const actual = classifyFailure(failure);

    expect(actual).toBe(expected);
  });
});

describe("decideNextStep", () => {
  it("moves on and cools the entry for the seconds Retry-After announces", () => {
    const failed = firstAttempt({ kind: "http", status: 429, retryAfter: "17" });

    const expected = { action: "next_entry", cooldown: { scope: "entry", durationMs: 17_000 } };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it("reads a Retry-After given as an HTTP date", () => {
    const failed = firstAttempt({
      kind: "http",
      status: 429,
      retryAfter: "Sat, 21 Nov 2026 12:02:00 GMT",
    });

    const expected = { action: "next_entry", cooldown: { scope: "entry", durationMs: 120_000 } };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it.each([
    ["a fraction of seconds", "1.5", 1_500],
    ["absent", undefined, 60_000],
    ["a word", "soon", 60_000],
    ["a negative number", "-1", 60_000],
    ["a loose date", "2026-11-21", 60_000],
  ])("cools a rate limit when Retry-After is %s", (_, retryAfter, expectedDurationMs) => {
    const failed = firstAttempt({ kind: "http", status: 429, retryAfter });

    const expected = {
      action: "next_entry",
      cooldown: { scope: "entry", durationMs: expectedDurationMs },
    };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it("rests the whole provider until an account quota resets", () => {
    const resetsAt = NOW + 12 * 3_600_000;
    const failed = firstAttempt({
      kind: "http",
      status: 429,
      quota: { isDaily: false, resetsAt },
    });

    const expected = {
      action: "next_entry",
      cooldown: { scope: "provider", durationMs: 12 * 3_600_000 },
    };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it.each([
    ["no reset", undefined],
    ["a reset already past", NOW - 5_000],
  ])("rests the provider an hour for a daily quota with %s", (_, resetsAt) => {
    const quota = resetsAt === undefined ? { isDaily: true } : { isDaily: true, resetsAt };
    const failed = firstAttempt({ kind: "http", status: 429, quota });

    const expected = {
      action: "next_entry",
      cooldown: { scope: "provider", durationMs: 3_600_000 },
    };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it("rests only the model when an exhausted window resets within two minutes", () => {
    const failed = firstAttempt({
      kind: "http",
      status: 429,
      quota: { isDaily: false, resetsAt: NOW + 40_000 },
    });

    const expected = { action: "next_entry", cooldown: { scope: "entry", durationMs: 60_000 } };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it("caps a rate limit cooldown at 24 hours", () => {
    const failed = firstAttempt({ kind: "http", status: 429, retryAfter: "604800" });

    const expectedDurationMs = 86_400_000;
    const actual = decideNextStep(failed);
    const actualDurationMs = actual.action === "next_entry" ? actual.cooldown?.durationMs : 0;

    expect(actualDurationMs).toBe(expectedDurationMs);
  });

  it.each([401, 402, 403])("cools the whole provider for 5 minutes on a %i", (status) => {
    const failed = firstAttempt({ kind: "http", status });

    const expected = {
      action: "next_entry",
      cooldown: { scope: "provider", durationMs: 300_000 },
    };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it("cools the entry for 5 minutes when the model is not found", () => {
    const failed = firstAttempt({ kind: "http", status: 404 });

    const expected = { action: "next_entry", cooldown: { scope: "entry", durationMs: 300_000 } };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it.each([
    { kind: "http", status: 503 },
    { kind: "network", code: "ECONNREFUSED" },
  ] as const)("retries the same entry once after 500 ms on %j", (failure) => {
    const failed = firstAttempt(failure);

    const expected = { action: "retry_same", delayMs: 500 };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it("moves on with a 30 second cooldown when the retry fails too", () => {
    const failed: FailedAttempt = { ...firstAttempt({ kind: "network" }), attempt: 2 };

    const expected = { action: "next_entry", cooldown: { scope: "entry", durationMs: 30_000 } };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it("moves on at once and rests the entry 5 minutes after a timeout", () => {
    const failed = firstAttempt({ kind: "timeout" });

    const expected = { action: "next_entry", cooldown: { scope: "entry", durationMs: 300_000 } };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it("moves on without retry or cooldown on an invalid request", () => {
    const failed = firstAttempt({ kind: "http", status: 400 });

    const expected = { action: "next_entry" };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it("stops when the harness cancelled the request", () => {
    const failed = firstAttempt({ kind: "cancelled" });

    const expected = { action: "stop" };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });

  it("stops on any failure once the first streamed byte reached the harness", () => {
    const failed: FailedAttempt = {
      ...firstAttempt({ kind: "http", status: 503 }),
      isStreamCommitted: true,
    };

    const expected = { action: "stop" };
    const actual = decideNextStep(failed);

    expect(actual).toEqual(expected);
  });
});

describe("createCooldownTracker", () => {
  it("reports when an entry cooldown ends and frees the entry after it", () => {
    const { clock, advance } = createFakeClock(NOW);
    const tracker = createCooldownTracker(clock);

    tracker.coolDown(ZAI_LLAMA, { scope: "entry", durationMs: 60_000 });

    const expectedEndsAt = NOW + 60_000;
    const actualEndsAt = tracker.cooldownEndsAt(ZAI_LLAMA);
    const actualOtherModel = tracker.cooldownEndsAt(ZAI_QWEN);

    advance(60_000);

    const actualAfterwards = tracker.cooldownEndsAt(ZAI_LLAMA);

    expect(actualEndsAt).toBe(expectedEndsAt);
    expect(actualOtherModel).toBeUndefined();
    expect(actualAfterwards).toBeUndefined();
  });

  it("applies a provider cooldown to every model of that provider", () => {
    const { clock } = createFakeClock(NOW);
    const tracker = createCooldownTracker(clock);

    tracker.coolDown(ZAI_LLAMA, { scope: "provider", durationMs: 300_000 });

    const expectedEndsAt = NOW + 300_000;
    const actualEndsAt = tracker.cooldownEndsAt(ZAI_QWEN);

    expect(actualEndsAt).toBe(expectedEndsAt);
  });

  it("ends every rest of a provider when no model is named", () => {
    const tracker = createCooldownTracker(createFakeClock(NOW).clock);
    const otherProvider: ChainEntry = { provider: "mistral", model: "mistral-small" };

    tracker.coolDown(ZAI_LLAMA, { scope: "entry", durationMs: 60_000 });
    tracker.coolDown(ZAI_QWEN, { scope: "provider", durationMs: 300_000 });
    tracker.coolDown(otherProvider, { scope: "entry", durationMs: 60_000 });
    tracker.end({ provider: "zai" });

    const expected = [{ ...otherProvider, scope: "entry", endsAt: NOW + 60_000 }];
    const actual = tracker.list();
    const actualZai = tracker.cooldownEndsAt(ZAI_LLAMA);

    expect(actual).toEqual(expected);
    expect(actualZai).toBeUndefined();
  });

  it("ends only the named entry's rest and keeps the provider-wide one", () => {
    const tracker = createCooldownTracker(createFakeClock(NOW).clock);

    tracker.coolDown(ZAI_LLAMA, { scope: "entry", durationMs: 60_000 });
    tracker.coolDown(ZAI_QWEN, { scope: "entry", durationMs: 60_000 });
    tracker.coolDown(ZAI_QWEN, { scope: "provider", durationMs: 300_000 });
    tracker.end({ provider: "zai", model: ZAI_LLAMA.model });

    const expected = [
      { ...ZAI_QWEN, scope: "entry", endsAt: NOW + 60_000 },
      { scope: "provider", provider: "zai", endsAt: NOW + 300_000 },
    ];
    const actual = tracker.list();

    expect(actual).toEqual(expected);
  });

  it("ends nothing when no rest matches", () => {
    const tracker = createCooldownTracker(createFakeClock(NOW).clock);

    tracker.coolDown(ZAI_LLAMA, { scope: "entry", durationMs: 60_000 });
    tracker.end({ provider: "mistral" });
    tracker.end({ provider: "zai", model: "unknown-model" });

    const expectedCount = 1;
    const actualCount = tracker.list().length;

    expect(actualCount).toBe(expectedCount);
  });

  it("lists only the cooldowns that have not ended yet", () => {
    const { clock, advance } = createFakeClock(NOW);
    const tracker = createCooldownTracker(clock);

    tracker.coolDown(ZAI_LLAMA, { scope: "entry", durationMs: 30_000 });
    tracker.coolDown(ZAI_QWEN, { scope: "provider", durationMs: 120_000 });
    advance(60_000);

    const expected = [{ scope: "provider", provider: "zai", endsAt: NOW + 120_000 }];
    const actual = tracker.list();

    expect(actual).toEqual(expected);
  });

  it("keeps the later end when a shorter cooldown arrives", () => {
    const { clock } = createFakeClock(NOW);
    const tracker = createCooldownTracker(clock);

    tracker.coolDown(ZAI_LLAMA, { scope: "entry", durationMs: 120_000 });
    tracker.coolDown(ZAI_LLAMA, { scope: "entry", durationMs: 30_000 });

    const expectedEndsAt = NOW + 120_000;
    const actualEndsAt = tracker.cooldownEndsAt(ZAI_LLAMA);

    expect(actualEndsAt).toBe(expectedEndsAt);
  });
});
