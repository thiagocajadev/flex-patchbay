import { describe, expect, it } from "vitest";
import type { RequestRecord } from "@/api/api.contract.ts";
import { buildCooldownRows, buildRequestRows, formatDuration } from "./status.view.ts";

const ANSWERED: RequestRecord = {
  id: 2,
  startedAt: "2026-11-21T12:00:00.000Z",
  durationMs: 1250,
  protocol: "openai-chat",
  requestedModel: "fast",
  isStream: true,
  status: 200,
  answeredBy: { provider: "google", model: "gemini-flash" },
  attempts: [
    {
      provider: "groq",
      model: "first",
      isAnswered: false,
      reason: "rate_limited",
      detail: "limit",
    },
    { provider: "google", model: "gemini-flash", isAnswered: true },
  ],
};

describe("buildRequestRows", () => {
  it("names who answered, the failed attempts with their reason and a success tone", () => {
    const expected = {
      model: "fast",
      answeredBy: "google · gemini-flash",
      failures: [
        {
          key: "0-groq · first",
          target: "groq · first",
          reason: "status.reasonRateLimited",
          count: 1,
        },
      ],
      resultTone: "success",
      resultLabel: { code: 200 },
      detail: undefined,
      duration: "1.3 s",
    };
    const actual = buildRequestRows([ANSWERED], "en")[0];

    expect(actual).toMatchObject(expected);
  });

  it("marks a request still running and a failed one", () => {
    const running = {
      ...ANSWERED,
      status: undefined,
      durationMs: undefined,
      answeredBy: undefined,
    };
    const failed = {
      ...ANSWERED,
      status: 502,
      answeredBy: undefined,
      detail: "every provider failed",
    };

    const expectedRunning = { resultTone: "neutral", resultLabel: { text: "status.inProgress" } };
    const expectedFailed = { resultTone: "destructive", detail: "every provider failed" };
    const [actualRunning, actualFailed] = buildRequestRows([running, failed], "en");

    expect(actualRunning).toMatchObject(expectedRunning);
    expect(actualFailed).toMatchObject(expectedFailed);
  });
});

describe("failure grouping", () => {
  it("collapses a retry of the same entry into one line with a count", () => {
    const retried = {
      ...ANSWERED,
      attempts: [
        { provider: "groq", model: "first", isAnswered: false, reason: "network" as const },
        { provider: "groq", model: "first", isAnswered: false, reason: "network" as const },
      ],
    };

    const expected = [
      { key: "0-groq · first", target: "groq · first", reason: "status.reasonNetwork", count: 2 },
    ];
    const actual = buildRequestRows([retried], "en")[0]?.failures;

    expect(actual).toEqual(expected);
  });
});

describe("buildCooldownRows", () => {
  it("lists the soonest end first and tells a whole-provider cooldown apart", () => {
    const cooldowns = [
      {
        scope: "entry" as const,
        provider: "groq",
        model: "first",
        endsAt: Date.parse("2026-11-21T12:05:00Z"),
      },
      {
        scope: "provider" as const,
        provider: "google",
        endsAt: Date.parse("2026-11-21T12:01:00Z"),
      },
    ];

    const expected = [
      { provider: "google", model: undefined },
      { provider: "groq", model: "first" },
    ];
    const actual = buildCooldownRows(cooldowns, "en");

    expect(actual).toMatchObject(expected);
  });
});

describe("formatDuration", () => {
  it("uses milliseconds under a second and seconds above", () => {
    const expected = ["840 ms", "2.0 s"];
    const actual = [formatDuration(840), formatDuration(2000)];

    expect(actual).toEqual(expected);
  });
});
