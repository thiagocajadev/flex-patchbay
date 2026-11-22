import { setTimeout as wait } from "node:timers/promises";
import type {
  ConversationRequest,
  ConversationResponse,
  StreamEvent,
  UpstreamProtocol,
} from "./conversation.contract.ts";
import { collectStream } from "./conversation.stream.ts";
import {
  type CooldownTracker,
  decideNextStep,
  type FailedAttempt,
  type UpstreamFailure,
} from "./fallback.policy.ts";
import type { ProviderRegistry } from "./provider.registry.ts";
import type { ResolvedEntry } from "./route.resolve.ts";
import { sendAnthropicMessages } from "./upstream.anthropic.ts";
import type { UpstreamClient, UpstreamError, UpstreamTransport } from "./upstream.contract.ts";
import { sendOpenAiChat } from "./upstream.openai.ts";

type FallbackFailure =
  | { kind: "unavailable"; detail: string }
  | { kind: "upstream"; error: UpstreamError };

type FallbackEvent = { isOk: true; event: StreamEvent } | { isOk: false; error: FallbackFailure };

type AttemptOutcome =
  | { provider: string; model: string; isAnswered: true }
  | {
      provider: string;
      model: string;
      isAnswered: false;
      failure: UpstreamFailure;
      detail: string;
    };

type FallbackClients = Readonly<Record<UpstreamProtocol, UpstreamClient>>;

type FallbackContext = {
  entries: readonly ResolvedEntry[];
  request: ConversationRequest;
  registry: ProviderRegistry;
  cooldowns: CooldownTracker;
  transport: UpstreamTransport;
  signal: AbortSignal;
  clients?: FallbackClients;
  clock?: () => number;
  delay?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  onAttempt?: (outcome: AttemptOutcome) => void;
};

type FallbackRun = { events: AsyncIterable<FallbackEvent>; markResponseSent: () => void };

type CollectedFallback =
  | { isOk: true; response: ConversationResponse }
  | { isOk: false; error: FallbackFailure };

const DEFAULT_CLIENTS: FallbackClients = {
  "anthropic-messages": sendAnthropicMessages,
  "openai-chat": sendOpenAiChat,
};

function startFallback(context: FallbackContext): FallbackRun {
  let isStreamCommitted = false;
  const run: FallbackRun = {
    events: followChain(context, () => isStreamCommitted),
    markResponseSent: () => {
      isStreamCommitted = true;
    },
  };

  return run;
}

async function collectFallback(run: FallbackRun): Promise<CollectedFallback> {
  let events: StreamEvent[] = [];

  for await (const entry of run.events) {
    if (!entry.isOk) {
      const failed: CollectedFallback = { isOk: false, error: entry.error };

      return failed;
    }

    if (entry.event.type === "message_start") {
      events = [];
    }

    events.push(entry.event);

    if (entry.event.type === "message_end") {
      const collected = collectStream(events);
      const answer: CollectedFallback = collected.isOk
        ? { isOk: true, response: collected.value }
        : { isOk: false, error: { kind: "unavailable", detail: collected.error.reason } };

      return answer;
    }
  }

  const failed: CollectedFallback = {
    isOk: false,
    error: { kind: "unavailable", detail: "the route produced no complete response" },
  };

  return failed;
}

async function* followChain(
  context: FallbackContext,
  isCommitted: () => boolean,
): AsyncGenerator<FallbackEvent> {
  let lastError: UpstreamError | undefined;
  let missingProvider: string | undefined;

  for (const entry of context.entries) {
    let attempt = 0;

    while (!context.signal.aborted && context.cooldowns.cooldownEndsAt(entry) === undefined) {
      attempt += 1;
      const provider = context.registry.get(entry.provider);

      if (provider === undefined) {
        missingProvider = entry.provider;
        break;
      }

      const client = (context.clients ?? DEFAULT_CLIENTS)[entry.protocol];
      const answer = await client(
        {
          provider,
          connection: { baseUrl: entry.baseUrl, apiKey: entry.apiKey },
          request: { ...context.request, model: entry.model },
          signal: context.signal,
        },
        context.transport,
      );

      let failure: UpstreamError | undefined;

      if (!answer.isOk) {
        failure = answer;
      } else {
        for await (const received of answer.events) {
          if (!received.isOk) {
            failure = received;
            break;
          }

          // why: a consumer such as collectFallback stops at message_end and never resumes the generator
          if (received.event.type === "message_end") {
            context.onAttempt?.({ provider: entry.provider, model: entry.model, isAnswered: true });
          }

          yield { isOk: true, event: received.event };

          if (received.event.type === "message_end") {
            return;
          }
        }
      }

      if (failure === undefined) {
        failure = {
          failure: { kind: "network", code: "STREAM_TRUNCATED" },
          detail: `${provider.label}: the stream ended before message_end`,
        };
      }

      lastError = failure;
      context.onAttempt?.({
        provider: entry.provider,
        model: entry.model,
        isAnswered: false,
        failure: failure.failure,
        detail: failure.detail,
      });
      const failedAttempt: FailedAttempt = {
        failure: failure.failure,
        attempt,
        isStreamCommitted: isCommitted(),
        now: (context.clock ?? Date.now)(),
      };
      const step = decideNextStep(failedAttempt);

      if (step.action === "stop") {
        yield { isOk: false, error: { kind: "upstream", error: failure } };
        return;
      }

      if (step.action === "next_entry") {
        if (step.cooldown !== undefined) {
          context.cooldowns.coolDown(entry, step.cooldown);
        }

        break;
      }

      try {
        await (context.delay ?? waitForRetry)(step.delayMs, context.signal);
      } catch {
        const cancelled: UpstreamError = {
          failure: { kind: "cancelled" },
          detail: "the request was cancelled",
        };

        yield { isOk: false, error: { kind: "upstream", error: cancelled } };
        return;
      }
    }
  }

  const failure: FallbackFailure = context.signal.aborted
    ? {
        kind: "upstream",
        error: { failure: { kind: "cancelled" }, detail: "the request was cancelled" },
      }
    : lastError !== undefined
      ? { kind: "upstream", error: lastError }
      : missingProvider !== undefined
        ? { kind: "unavailable", detail: `provider ${missingProvider} is not configured` }
        : { kind: "unavailable", detail: "every route entry is cooling down" };
  const ended: FallbackEvent = { isOk: false, error: failure };

  yield ended;
}

function waitForRetry(milliseconds: number, signal: AbortSignal): Promise<void> {
  const waited = wait(milliseconds, undefined, { signal });

  return waited;
}

export type {
  AttemptOutcome,
  CollectedFallback,
  FallbackContext,
  FallbackEvent,
  FallbackFailure,
  FallbackRun,
};
export { collectFallback, startFallback };
