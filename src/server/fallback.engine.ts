import { setTimeout as wait } from "node:timers/promises";
import type {
  ConversationRequest,
  ConversationResponse,
  StreamEvent,
  UpstreamProtocol,
} from "./conversation.contract.ts";
import { collectStream } from "./conversation.stream.ts";
import {
  type AttemptTimeouts,
  checkPaidEntry,
  selectTimeouts,
  watchAttempt,
} from "./fallback.guard.ts";
import {
  type CooldownTracker,
  classifyFailure,
  decideNextStep,
  type FailedAttempt,
  type FailureClass,
  type UpstreamFailure,
} from "./fallback.policy.ts";
import type { Provider, ProviderRegistry } from "./provider.registry.ts";
import type { ResolvedEntry } from "./route.resolve.ts";
import { sendAnthropicMessages } from "./upstream.anthropic.ts";
import type { UpstreamClient, UpstreamError, UpstreamTransport } from "./upstream.contract.ts";
import { sendOpenAiChat } from "./upstream.openai.ts";
import { sendOpenAiResponses } from "./upstream.responses.ts";
import type { UsageCounter } from "./usage.counter.ts";

type ChainOutcome = {
  provider: string;
  model: string;
  reason: string;
  failureClass?: FailureClass;
};

type FallbackFailure =
  | { kind: "unavailable"; detail: string; outcomes?: ChainOutcome[] }
  | { kind: "upstream"; error: UpstreamError; outcomes?: ChainOutcome[] };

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
  usage?: UsageCounter;
  timeouts?: AttemptTimeouts;
  skipped?: readonly ChainOutcome[];
};

type FallbackRun = { events: AsyncIterable<FallbackEvent>; markResponseSent: () => void };

type CollectedFallback =
  | { isOk: true; response: ConversationResponse }
  | { isOk: false; error: FallbackFailure };

const DEFAULT_CLIENTS: FallbackClients = {
  "anthropic-messages": sendAnthropicMessages,
  "openai-chat": sendOpenAiChat,
  "openai-responses": sendOpenAiResponses,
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
  const outcomes: ChainOutcome[] = [...(context.skipped ?? [])];
  const reservedProviders = new Set<string>();
  let lastError: UpstreamError | undefined;

  for (const entry of context.entries) {
    const provider = context.registry.get(entry.provider);

    if (provider === undefined) {
      outcomes.push(skipEntry(entry, `skipped: provider ${entry.provider} is not configured`));
      continue;
    }

    if (context.signal.aborted) {
      break;
    }

    const isCooling = context.cooldowns.cooldownEndsAt(entry) !== undefined;

    // why: one harness request spends one unit of a provider's cap, whatever retries or automatic models it takes, and a cooling entry spends none (Epic 6 and Routes screen reviews)
    if (!isCooling && !reservedProviders.has(provider.id)) {
      const paid = await checkPaidEntry(provider, context.usage);

      if (!paid.isAllowed) {
        outcomes.push(skipEntry(entry, paid.reason));
        continue;
      }

      reservedProviders.add(provider.id);
    }

    let attempt = 0;
    let entryOutcome: ChainOutcome | undefined;

    while (!context.signal.aborted && context.cooldowns.cooldownEndsAt(entry) === undefined) {
      attempt += 1;
      const attempted = yield* attemptEntry(context, entry, provider);

      if (attempted.isAnswered) {
        return;
      }

      const failure = attempted.failure;

      lastError = failure;
      entryOutcome = {
        provider: entry.provider,
        model: entry.model,
        reason: failure.detail,
        failureClass: classifyFailure(failure.failure),
      };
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
        outcomes.push(entryOutcome);
        yield { isOk: false, error: { kind: "upstream", error: failure, outcomes } };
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

        yield { isOk: false, error: { kind: "upstream", error: cancelled, outcomes } };
        return;
      }
    }

    outcomes.push(
      entryOutcome ?? skipEntry(entry, "skipped: cooling down after an earlier failure"),
    );
  }

  yield { isOk: false, error: describeChainEnd(context.signal, lastError, outcomes) };
}

type AttemptResult = { isAnswered: true } | { isAnswered: false; failure: UpstreamError };

const ANSWERED: AttemptResult = { isAnswered: true };

// why: the first-byte timer covers the wait for headers, and the idle timer is paused while a chunk is with the harness, so a slow reader never times out the provider
async function* attemptEntry(
  context: FallbackContext,
  entry: ResolvedEntry,
  provider: Provider,
): AsyncGenerator<FallbackEvent, AttemptResult> {
  const timeouts = context.timeouts ?? selectTimeouts(provider);
  const watch = watchAttempt(context.signal);

  try {
    watch.arm(timeouts.firstByteMs);
    const client = (context.clients ?? DEFAULT_CLIENTS)[entry.protocol];
    const answer = await client(
      {
        provider,
        connection: { baseUrl: entry.baseUrl, apiKey: entry.apiKey },
        request: { ...context.request, model: entry.model },
        signal: watch.signal,
      },
      context.transport,
    );

    if (!answer.isOk) {
      const refused: AttemptResult = { isAnswered: false, failure: answer };

      return refused;
    }

    watch.arm(timeouts.idleMs);

    for await (const received of answer.events) {
      watch.pause();

      if (!received.isOk) {
        const broken: AttemptResult = { isAnswered: false, failure: received };

        return broken;
      }

      // why: a consumer such as collectFallback stops at message_end and never resumes the generator
      if (received.event.type === "message_end") {
        context.onAttempt?.({ provider: entry.provider, model: entry.model, isAnswered: true });
      }

      yield { isOk: true, event: received.event };

      if (received.event.type === "message_end") {
        return ANSWERED;
      }

      watch.arm(timeouts.idleMs);
    }

    const truncated: AttemptResult = {
      isAnswered: false,
      failure: {
        failure: { kind: "network", code: "STREAM_TRUNCATED" },
        detail: `${provider.label}: the stream ended before message_end`,
      },
    };

    return truncated;
  } finally {
    watch.pause();
  }
}

function skipEntry(entry: ResolvedEntry, reason: string): ChainOutcome {
  const skipped: ChainOutcome = { provider: entry.provider, model: entry.model, reason };

  return skipped;
}

function describeChainEnd(
  signal: AbortSignal,
  lastError: UpstreamError | undefined,
  outcomes: ChainOutcome[],
): FallbackFailure {
  const failure: FallbackFailure = signal.aborted
    ? {
        kind: "upstream",
        error: { failure: { kind: "cancelled" }, detail: "the request was cancelled" },
        outcomes,
      }
    : lastError !== undefined
      ? { kind: "upstream", error: lastError, outcomes }
      : { kind: "unavailable", detail: "no provider of the route could be tried", outcomes };

  return failure;
}

function waitForRetry(milliseconds: number, signal: AbortSignal): Promise<void> {
  const waited = wait(milliseconds, undefined, { signal });

  return waited;
}

export type {
  AttemptOutcome,
  ChainOutcome,
  CollectedFallback,
  FallbackContext,
  FallbackEvent,
  FallbackFailure,
  FallbackRun,
};
export { collectFallback, startFallback };
