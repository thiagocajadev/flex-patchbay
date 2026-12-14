import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ConversationRequest, StreamEvent } from "./conversation.contract.ts";
import { type FallbackContext, type FallbackFailure, startFallback } from "./fallback.engine.ts";
import { selectTimeouts } from "./fallback.guard.ts";
import { createCooldownTracker } from "./fallback.policy.ts";
import { keyRingOf } from "./key.fixtures.ts";
import { buildProviderRegistry, type ProviderSetting } from "./provider.registry.ts";
import { describeFallbackProblem } from "./proxy.errors.ts";
import { listSkippedEntries, type ResolvedEntry } from "./route.resolve.ts";
import type { StreamEntry, UpstreamCall, UpstreamClient } from "./upstream.contract.ts";
import { createUsageCounter } from "./usage.counter.ts";

const NOW = Date.parse("2026-11-21T12:00:00");
const REQUEST: ConversationRequest = {
  model: "smart",
  messages: [{ role: "user", content: [{ type: "text", text: "Hello" }] }],
  stream: true,
};
const PAID_ENTRY: ResolvedEntry = {
  provider: "anthropic",
  model: "claude-sonnet-5-5",
  protocol: "anthropic-messages",
  baseUrl: "https://api.anthropic.com",
  apiKey: "secret-paid",
  tier: "paid",
};
const FREE_ENTRY: ResolvedEntry = {
  provider: "zai",
  model: "free-model",
  protocol: "openai-chat",
  baseUrl: "https://api.z.ai/api/paas/v4",
  apiKey: "secret-free",
  tier: "free",
};
const SHORT_TIMEOUTS = { firstByteMs: 30, idleMs: 30 };

let directory: string;

beforeEach(async () => {
  directory = await fileSystem.mkdtemp(path.join(os.tmpdir(), "flex-patchbay-guard-"));
});

afterEach(async () => {
  const target = await fileSystem.realpath(directory);
  const allowed = await fileSystem.realpath(os.tmpdir());

  if (!target.startsWith(`${allowed}${path.sep}`)) {
    throw new Error("test cleanup escaped the temporary directory");
  }

  await fileSystem.rm(target, { recursive: true, force: true });
});

function registryWith(settings: ProviderSetting[] = []) {
  const built = buildProviderRegistry(settings);

  if (!built.isOk) {
    throw new Error("registry must build");
  }

  return built.value;
}

async function* answerStream(model: string): AsyncGenerator<StreamEntry> {
  const events: StreamEvent[] = [
    { type: "message_start", id: "message-1", model, protocol: "openai-chat" },
    { type: "text_delta", index: 0, text: "Answer" },
    { type: "message_end", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } },
  ];

  for (const event of events) {
    yield { isOk: true, event };
  }
}

function waitForAbort(call: UpstreamCall): Promise<StreamEntry> {
  const aborted = new Promise<StreamEntry>((resolve) => {
    call.signal.addEventListener("abort", () => {
      const isTimeout =
        (call.signal.reason as { name?: string } | undefined)?.name === "TimeoutError";

      resolve({
        isOk: false,
        failure: isTimeout ? { kind: "timeout" } : { kind: "cancelled" },
        detail: isTimeout ? "the request timed out" : "the request was cancelled",
      });
    });
  });

  return aborted;
}

async function runChain(
  overrides: Partial<FallbackContext> & Pick<FallbackContext, "entries" | "clients">,
): Promise<{ answeredBy: string | undefined; failure: FallbackFailure | undefined }> {
  const run = startFallback({
    request: REQUEST,
    registry: registryWith(),
    cooldowns: createCooldownTracker(() => NOW),
    transport: { fetch },
    signal: new AbortController().signal,
    clock: () => NOW,
    ...overrides,
  });
  let answeredBy: string | undefined;
  let failure: FallbackFailure | undefined;

  for await (const entry of run.events) {
    if (!entry.isOk) {
      failure = entry.error;
    } else if (entry.event.type === "message_start") {
      answeredBy = entry.event.model;
    }
  }

  const outcome = { answeredBy, failure };

  return outcome;
}

describe("paid providers", () => {
  it("skips a paid entry whose settings do not opt in, and says why", async () => {
    const called: string[] = [];
    const client: UpstreamClient = async (call) => {
      called.push(call.provider.id);

      return { isOk: true, events: answerStream(call.request.model) };
    };

    const actual = await runChain({
      entries: [PAID_ENTRY, FREE_ENTRY],
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
    });

    expect(called).toEqual(["zai"]);
    expect(actual.answeredBy).toBe("free-model");
  });

  it("answers from a paid entry once its settings set allowPaid", async () => {
    const client: UpstreamClient = async (call) => ({
      isOk: true,
      events: answerStream(call.request.model),
    });

    const actual = await runChain({
      entries: [PAID_ENTRY, FREE_ENTRY],
      registry: registryWith([{ id: "anthropic", allowPaid: true }]),
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
    });

    expect(actual.answeredBy).toBe("claude-sonnet-5-5");
  });

  it("stops a paid entry at its daily cap, and the count survives a restart", async () => {
    const client: UpstreamClient = async (call) => ({
      isOk: true,
      events: answerStream(call.request.model),
    });
    const settings = [{ id: "anthropic", allowPaid: true, dailyRequestCap: 2 }];
    const shared = {
      entries: [PAID_ENTRY, FREE_ENTRY],
      registry: registryWith(settings),
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
    };

    const first = await runChain({ ...shared, usage: createUsageCounter(directory, () => NOW) });
    const second = await runChain({ ...shared, usage: createUsageCounter(directory, () => NOW) });
    const third = await runChain({ ...shared, usage: createUsageCounter(directory, () => NOW) });
    const nextDay = await runChain({
      ...shared,
      usage: createUsageCounter(directory, () => NOW + 24 * 60 * 60 * 1000),
    });

    expect([first, second, third, nextDay].map((outcome) => outcome.answeredBy)).toEqual([
      "claude-sonnet-5-5",
      "claude-sonnet-5-5",
      "free-model",
      "claude-sonnet-5-5",
    ]);
  });
});

describe("timeouts", () => {
  it("moves to the next entry when a provider sends no headers in time, without retrying it", async () => {
    const called: string[] = [];
    const client: UpstreamClient = async (call) => {
      called.push(call.provider.id);

      if (call.provider.id === "anthropic") {
        const timedOut = await waitForAbort(call);

        return timedOut.isOk ? { isOk: true, events: answerStream("never") } : timedOut;
      }

      return { isOk: true, events: answerStream(call.request.model) };
    };

    const actual = await runChain({
      entries: [PAID_ENTRY, FREE_ENTRY],
      registry: registryWith([{ id: "anthropic", allowPaid: true }]),
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
      timeouts: SHORT_TIMEOUTS,
    });

    expect(called).toEqual(["anthropic", "zai"]);
    expect(actual.answeredBy).toBe("free-model");
  });

  it("moves to the next entry when a stream goes silent before any content", async () => {
    async function* silentStream(call: UpstreamCall): AsyncGenerator<StreamEntry> {
      yield {
        isOk: true,
        event: { type: "message_start", id: "m", model: "silent", protocol: "openai-chat" },
      };
      yield await waitForAbort(call);
    }
    const client: UpstreamClient = async (call) =>
      call.provider.id === "anthropic"
        ? { isOk: true, events: silentStream(call) }
        : { isOk: true, events: answerStream(call.request.model) };

    const actual = await runChain({
      entries: [PAID_ENTRY, FREE_ENTRY],
      registry: registryWith([{ id: "anthropic", allowPaid: true }]),
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
      timeouts: SHORT_TIMEOUTS,
    });

    expect(actual.answeredBy).toBe("free-model");
  });
});

describe("chain failure", () => {
  it("names every entry and its reason when the whole chain fails", async () => {
    const client: UpstreamClient = async (call) => ({
      isOk: false,
      failure: { kind: "http", status: 401 },
      detail: `${call.provider.label}: the key was rejected`,
    });

    const actual = await runChain({
      entries: [PAID_ENTRY, FREE_ENTRY],
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
    });
    const problem = describeFallbackProblem(actual.failure as FallbackFailure);

    expect(problem.status).toBe(502);
    expect(problem.message).toContain(
      "anthropic (claude-sonnet-5-5): skipped: Anthropic is a paid provider",
    );
    expect(problem.message).toContain("zai (free-model): Z.ai: the key was rejected");
  });

  it("answers 429 only when every provider tried was rate limited", async () => {
    const client: UpstreamClient = async (call) => ({
      isOk: false,
      failure: { kind: "http", status: 429 },
      detail: `${call.provider.label}: too many requests`,
    });

    const actual = await runChain({
      entries: [PAID_ENTRY, FREE_ENTRY],
      registry: registryWith([{ id: "anthropic", allowPaid: true }]),
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
    });
    const problem = describeFallbackProblem(actual.failure as FallbackFailure);

    expect(problem.status).toBe(429);
    expect(problem.message).toContain("anthropic (claude-sonnet-5-5)");
    expect(problem.message).toContain("zai (free-model)");
  });
});

describe("review follow-ups", () => {
  it("spends one unit of a paid cap per request, whatever retries it takes", async () => {
    let failures = 1;
    const client: UpstreamClient = async (call) => {
      if (failures > 0) {
        failures -= 1;

        return { isOk: false, failure: { kind: "http", status: 503 }, detail: "busy" };
      }

      return { isOk: true, events: answerStream(call.request.model) };
    };
    const shared = {
      entries: [PAID_ENTRY, FREE_ENTRY],
      registry: registryWith([{ id: "anthropic", allowPaid: true, dailyRequestCap: 1 }]),
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
      delay: async () => undefined,
    };

    const first = await runChain({ ...shared, usage: createUsageCounter(directory, () => NOW) });
    const second = await runChain({ ...shared, usage: createUsageCounter(directory, () => NOW) });

    expect(first.answeredBy).toBe("claude-sonnet-5-5");
    expect(second.answeredBy).toBe("free-model");
  });

  it("spends one unit of a paid cap per request when an automatic provider moves to its next model", async () => {
    const client: UpstreamClient = async (call) => {
      if (call.request.model === "claude-sonnet-5-5") {
        return { isOk: false, failure: { kind: "http", status: 404 }, detail: "unknown model" };
      }

      return { isOk: true, events: answerStream(call.request.model) };
    };

    const actual = await runChain({
      entries: [PAID_ENTRY, { ...PAID_ENTRY, model: "claude-haiku-5-5" }, FREE_ENTRY],
      registry: registryWith([{ id: "anthropic", allowPaid: true, dailyRequestCap: 1 }]),
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
      usage: createUsageCounter(directory, () => NOW),
    });

    expect(actual.answeredBy).toBe("claude-haiku-5-5");
  });

  it("caps a free provider that declares a daily cap", async () => {
    const client: UpstreamClient = async (call) => ({
      isOk: true,
      events: answerStream(call.request.model),
    });
    const usage = createUsageCounter(directory, () => NOW);
    const shared = {
      entries: [FREE_ENTRY],
      registry: registryWith([{ id: "zai", dailyRequestCap: 1 }]),
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
      usage,
    };

    const first = await runChain(shared);
    const second = await runChain(shared);

    expect(first.answeredBy).toBe("free-model");
    expect(second.failure?.outcomes?.[0]?.reason).toContain("daily cap of 1");
  });

  it("refuses a counted request when the day's count cannot be saved", async () => {
    await fileSystem.mkdir(path.join(directory, "usage.json"));
    const usage = createUsageCounter(directory, () => NOW);

    const actual = await usage.reserve("anthropic", 5);

    expect(actual).toBe("unsaved");
  });

  it("reads a damaged count with negative values as a fresh day", async () => {
    const today = "2026-11-21";
    await fileSystem.writeFile(
      path.join(directory, "usage.json"),
      JSON.stringify({ date: today, counts: { anthropic: -100 } }),
    );
    const usage = createUsageCounter(directory, () => NOW);

    const first = await usage.reserve("anthropic", 1);
    const second = await usage.reserve("anthropic", 1);

    expect([first, second]).toEqual(["reserved", "capped"]);
  });

  it("names entries left out before the chain with their reason", async () => {
    const client: UpstreamClient = async (call) => ({
      isOk: false,
      failure: { kind: "http", status: 401 },
      detail: `${call.provider.label}: the key was rejected`,
    });
    const skipped = listSkippedEntries(
      {
        requestedModel: "smart",
        routes: [
          {
            model: "smart",
            chain: [
              { provider: "mistral", model: "mistral-large-4" },
              { provider: "zai", model: "free-model" },
            ],
          },
        ],
        registry: registryWith(),
        keys: keyRingOf({ ZAI_API_KEY: "secret-free" }),
        cooldowns: createCooldownTracker(() => NOW),
      },
      [FREE_ENTRY],
    );

    const actual = await runChain({
      entries: [FREE_ENTRY],
      skipped,
      clients: { "openai-chat": client, "anthropic-messages": client, "openai-responses": client },
    });
    const problem = describeFallbackProblem(actual.failure as FallbackFailure);

    expect(problem.message).toContain(
      "mistral (mistral-large-4): skipped: MISTRAL_API_KEY is not set",
    );
    expect(problem.message).toContain("zai (free-model): Z.ai: the key was rejected");
  });
});

describe("selectTimeouts", () => {
  it("waits 600 s for the first byte of a provider without a key, and 60 s for the rest", () => {
    const registry = buildProviderRegistry([]);
    const presets = registry.isOk ? registry.value : new Map();

    const actualLocal = selectTimeouts(presets.get("ollama")).firstByteMs;
    const actualCloud = selectTimeouts(presets.get("zai")).firstByteMs;

    expect(actualLocal).toBe(600_000);
    expect(actualCloud).toBe(60_000);
  });
});
