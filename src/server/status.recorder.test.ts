import { describe, expect, it } from "vitest";
import { createStatusRecorder } from "./status.recorder.ts";

const NOW = Date.parse("2026-11-21T12:00:00Z");
const START = { protocol: "openai-chat" as const, requestedModel: "fast", isStream: true };

describe("createStatusRecorder", () => {
  it("counts the requests still in flight, each one once", () => {
    const recorder = createStatusRecorder(() => NOW, 1);
    const first = recorder.begin(START);
    const second = recorder.begin(START);

    const actualBoth = recorder.countActive();
    first.finish({ status: 200 });
    first.finish({ status: 499 });
    const actualOne = recorder.countActive();
    second.finish({ status: 200 });
    const actualNone = recorder.countActive();

    expect(actualBoth).toBe(2);
    expect(actualOne).toBe(1);
    expect(actualNone).toBe(0);
  });

  it("records the attempts, the provider that answered and the duration", () => {
    let current = NOW;
    const recorder = createStatusRecorder(() => current);
    const trace = recorder.begin(START);

    trace.recordAttempt({
      provider: "zai",
      model: "first",
      isAnswered: false,
      failure: { kind: "http", status: 429 },
      detail: "Z.ai: rate limited",
    });
    trace.recordAttempt({ provider: "google", model: "second", isAnswered: true });
    current += 250;
    trace.finish({ status: 200 });

    const expected = [
      {
        id: 1,
        startedAt: "2026-11-21T12:00:00.000Z",
        durationMs: 250,
        protocol: "openai-chat",
        requestedModel: "fast",
        isStream: true,
        status: 200,
        answeredBy: { provider: "google", model: "second" },
        attempts: [
          {
            provider: "zai",
            model: "first",
            isAnswered: false,
            reason: "rate_limited",
            detail: "Z.ai: rate limited",
          },
          { provider: "google", model: "second", isAnswered: true },
        ],
        detail: undefined,
      },
    ];
    const actual = recorder.list();

    expect(actual).toEqual(expected);
  });

  it("keeps only the newest records up to its capacity, newest first", () => {
    const recorder = createStatusRecorder(() => NOW, 2);

    recorder.begin({ ...START, requestedModel: "one" });
    recorder.begin({ ...START, requestedModel: "two" });
    recorder.begin({ ...START, requestedModel: "three" });

    const expectedModels = ["three", "two"];
    const actualModels = recorder.list().map((record) => record.requestedModel);

    expect(actualModels).toEqual(expectedModels);
  });

  it("returns copies, so a reader cannot change what was recorded", () => {
    const recorder = createStatusRecorder(() => NOW);

    recorder.begin(START);
    const [copy] = recorder.list();

    if (copy !== undefined) {
      copy.requestedModel = "changed";
    }

    const expectedModel = "fast";
    const actualModel = recorder.list()[0]?.requestedModel;

    expect(actualModel).toBe(expectedModel);
  });
});
