import { describe, expect, it } from "vitest";
import type { ConversationRequest, StreamEvent } from "./conversation.contract.ts";
import { collectFallback, startFallback } from "./fallback.engine.ts";
import { createCooldownTracker } from "./fallback.policy.ts";
import { buildProviderRegistry } from "./provider.registry.ts";
import type { ResolvedEntry } from "./route.resolve.ts";
import type { UpstreamClient } from "./upstream.contract.ts";

const NOW = Date.parse("2026-11-21T12:00:00Z");
const REQUEST: ConversationRequest = {
  model: "claude-sonnet-5-5",
  messages: [{ role: "user", content: [{ type: "text", text: "Hello" }] }],
  stream: true,
};
const ENTRIES: ResolvedEntry[] = [
  {
    provider: "zai",
    model: "first",
    protocol: "openai-chat",
    baseUrl: "https://first.example/v1",
    apiKey: "secret-a",
    tier: "free",
  },
  {
    provider: "zai",
    model: "second",
    protocol: "openai-chat",
    baseUrl: "https://first.example/v1",
    apiKey: "secret-a",
    tier: "free",
  },
  {
    provider: "google",
    model: "third",
    protocol: "openai-chat",
    baseUrl: "https://third.example/v1",
    apiKey: "secret-b",
    tier: "free",
  },
];

function registry() {
  const built = buildProviderRegistry([]);

  if (!built.isOk) {
    throw new Error("preset registry must build");
  }

  return built.value;
}

function entriesFor(model: string): AsyncIterable<{ isOk: true; event: StreamEvent }> {
  async function* stream() {
    yield {
      isOk: true as const,
      event: {
        type: "message_start" as const,
        id: "message-1",
        model,
        protocol: "openai-chat" as const,
      },
    };
    yield { isOk: true as const, event: { type: "text_delta" as const, index: 0, text: "Answer" } };
    yield {
      isOk: true as const,
      event: {
        type: "message_end" as const,
        stopReason: "end_turn" as const,
        usage: { inputTokens: 1, outputTokens: 1 },
      },
    };
  }

  const produced = stream();

  return produced;
}

describe("startFallback", () => {
  it("tries configured entries in order and returns the first complete answer", async () => {
    const attempted: string[] = [];
    const client: UpstreamClient = async (call) => {
      attempted.push(call.request.model);
      const answer =
        call.request.model === "first"
          ? {
              isOk: false as const,
              failure: { kind: "http" as const, status: 429 },
              detail: "limit",
            }
          : { isOk: true as const, events: entriesFor(call.request.model) };

      return answer;
    };
    const run = startFallback({
      entries: ENTRIES,
      request: REQUEST,
      registry: registry(),
      cooldowns: createCooldownTracker(() => NOW),
      transport: { fetch },
      signal: new AbortController().signal,
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
      clock: () => NOW,
    });

    const actualEvents = [];
    for await (const event of run.events) {
      actualEvents.push(event);
    }
    const expectedAttempts = ["first", "second"];
    const actualAttempts = attempted;
    const actualLastEvent = actualEvents.at(-1);

    expect(actualAttempts).toEqual(expectedAttempts);
    expect(actualLastEvent).toMatchObject({ isOk: true, event: { type: "message_end" } });
  });

  it("reports each attempt to the observer with its outcome", async () => {
    const client: UpstreamClient = async (call) => {
      const answer =
        call.request.model === "first"
          ? {
              isOk: false as const,
              failure: { kind: "http" as const, status: 429 },
              detail: "limit",
            }
          : { isOk: true as const, events: entriesFor(call.request.model) };

      return answer;
    };
    const outcomes: unknown[] = [];
    const run = startFallback({
      entries: ENTRIES,
      request: REQUEST,
      registry: registry(),
      cooldowns: createCooldownTracker(() => NOW),
      transport: { fetch },
      signal: new AbortController().signal,
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
      clock: () => NOW,
      onAttempt: (outcome) => outcomes.push(outcome),
    });

    await collectFallback(run);

    const expected = [
      {
        provider: "zai",
        model: "first",
        isAnswered: false,
        failure: { kind: "http", status: 429 },
        detail: "limit",
      },
      { provider: "zai", model: "second", isAnswered: true },
    ];
    const actual = outcomes;

    expect(actual).toEqual(expected);
  });

  it("moves past an entry whose provider is not configured", async () => {
    const attempted: string[] = [];
    const client: UpstreamClient = async (call) => {
      attempted.push(call.request.model);
      const answer = { isOk: true as const, events: entriesFor(call.request.model) };

      return answer;
    };
    const missing: ResolvedEntry = {
      ...ENTRIES[0],
      provider: "removed",
      model: "lost",
    } as ResolvedEntry;
    const run = startFallback({
      entries: [missing, ENTRIES[2] as ResolvedEntry],
      request: REQUEST,
      registry: registry(),
      cooldowns: createCooldownTracker(() => NOW),
      transport: { fetch },
      signal: new AbortController().signal,
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
      clock: () => NOW,
    });

    const actual = await collectFallback(run);
    const expectedAttempts = ["third"];

    expect(attempted).toEqual(expectedAttempts);
    expect(actual.isOk).toBe(true);
  });

  it("rechecks provider cooldown before trying a later entry of the same provider", async () => {
    const attempted: string[] = [];
    const client: UpstreamClient = async (call) => {
      attempted.push(call.request.model);
      const answer =
        call.request.model === "first"
          ? {
              isOk: false as const,
              failure: { kind: "http" as const, status: 401 },
              detail: "bad credential",
            }
          : { isOk: true as const, events: entriesFor(call.request.model) };

      return answer;
    };
    const run = startFallback({
      entries: ENTRIES,
      request: REQUEST,
      registry: registry(),
      cooldowns: createCooldownTracker(() => NOW),
      transport: { fetch },
      signal: new AbortController().signal,
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
      clock: () => NOW,
    });

    for await (const _event of run.events) {
      // why: consuming the run is what advances the cooldown policy
    }
    const expected = ["first", "third"];
    const actual = attempted;

    expect(actual).toEqual(expected);
  });

  it("does not retry or move after a response byte was sent", async () => {
    const attempted: string[] = [];
    const client: UpstreamClient = async (call) => {
      attempted.push(call.request.model);
      async function* broken() {
        yield {
          isOk: true as const,
          event: {
            type: "message_start" as const,
            id: "message-1",
            model: call.request.model,
            protocol: "openai-chat" as const,
          },
        };
        yield {
          isOk: false as const,
          failure: { kind: "network" as const },
          detail: "connection lost",
        };
      }

      return { isOk: true, events: broken() };
    };
    const run = startFallback({
      entries: ENTRIES,
      request: REQUEST,
      registry: registry(),
      cooldowns: createCooldownTracker(() => NOW),
      transport: { fetch },
      signal: new AbortController().signal,
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
      clock: () => NOW,
    });
    const iterator = run.events[Symbol.asyncIterator]();

    await iterator.next();
    run.markResponseSent();
    const actualFailure = await iterator.next();
    const expectedAttempts = ["first"];
    const actualAttempts = attempted;

    expect(actualFailure.value).toMatchObject({ isOk: false, error: { kind: "upstream" } });
    expect(actualAttempts).toEqual(expectedAttempts);
  });

  it("retries a transient failure once before moving to the next entry", async () => {
    const attempted: string[] = [];
    const client: UpstreamClient = async (call) => {
      attempted.push(call.request.model);
      const answer =
        attempted.length === 1
          ? { isOk: false as const, failure: { kind: "network" as const }, detail: "reset" }
          : { isOk: true as const, events: entriesFor(call.request.model) };

      return answer;
    };
    const run = startFallback({
      entries: ENTRIES,
      request: REQUEST,
      registry: registry(),
      cooldowns: createCooldownTracker(() => NOW),
      transport: { fetch },
      signal: new AbortController().signal,
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
      clock: () => NOW,
      delay: async () => {},
    });

    for await (const _event of run.events) {
      // why: consuming the run is what advances retries
    }
    const expected = ["first", "first"];
    const actual = attempted;

    expect(actual).toEqual(expected);
  });

  it("stops before an attempt when the harness already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const attempted: string[] = [];
    const client: UpstreamClient = async (call) => {
      attempted.push(call.request.model);

      return { isOk: true, events: entriesFor(call.request.model) };
    };
    const run = startFallback({
      entries: ENTRIES,
      request: REQUEST,
      registry: registry(),
      cooldowns: createCooldownTracker(() => NOW),
      transport: { fetch },
      signal: controller.signal,
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
    });

    const actual = await collectFallback(run);
    const expectedAttempts: string[] = [];

    expect(attempted).toEqual(expectedAttempts);
    expect(actual).toMatchObject({
      isOk: false,
      error: { kind: "upstream", error: { failure: { kind: "cancelled" } } },
    });
  });
});
