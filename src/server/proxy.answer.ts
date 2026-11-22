import type { InboundProtocol } from "./conversation.contract.ts";
import {
  collectFallback,
  type FallbackEvent,
  type FallbackFailure,
  type FallbackRun,
} from "./fallback.engine.ts";
import type { ChainEntry, CooldownTracker } from "./fallback.policy.ts";
import { formatAnthropicResponse } from "./inbound.anthropic.ts";
import { formatChatCompletion } from "./inbound.chat.ts";
import type { ParsedConversation } from "./inbound.contract.ts";
import type { ParsedResponses } from "./inbound.responses.ts";
import { formatResponses } from "./inbound.responses.ts";
import { renderInboundStream, type WireChunk } from "./inbound.stream.ts";
import {
  composeProblemResponse,
  describeFallbackProblem,
  type ProxyProblem,
} from "./proxy.errors.ts";
import type { RequestTrace } from "./status.recorder.ts";

type AnswerContext = {
  protocol: InboundProtocol;
  conversation: ParsedConversation;
  parsedResponses?: ParsedResponses;
  run: FallbackRun;
  trace: RequestTrace;
  cancel: () => void;
  entries: readonly ChainEntry[];
  cooldowns: CooldownTracker;
  clock?: () => number;
  heartbeatMs?: number;
  statusHoldMs?: number;
};

type TappedRun = { run: FallbackRun; lastFailure: () => FallbackFailure | undefined };

const STATUS_OK = 200;
const STATUS_TOO_MANY_REQUESTS = 429;
const STATUS_CLIENT_CLOSED = 499;
const STATUS_INTERNAL = 500;
const MILLISECONDS_PER_SECOND = 1000;
const DEFAULT_STATUS_HOLD_MS = 45_000;
const STREAM_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache",
  "x-accel-buffering": "no",
};

async function answerConversation(context: AnswerContext): Promise<Response> {
  const response = context.conversation.request.stream
    ? await streamAnswer(context)
    : await collectAnswer(context);

  return response;
}

// why: the HTTP status is chosen at the first content or failure, so a chain that fails early gets a real status and retry-after
async function streamAnswer(context: AnswerContext): Promise<Response> {
  const tapped = tapFailures(context.run);
  const chunks = renderInboundStream({
    protocol: context.protocol,
    displayModel: context.conversation.displayModel,
    run: tapped.run,
    parsedResponses: context.parsedResponses,
    heartbeatMs: context.heartbeatMs,
  });
  const first = await skipLeadingPings(context, chunks, tapped);
  const failedBeforeContent = tapped.lastFailure();

  if (first.done || failedBeforeContent !== undefined) {
    const problem = describeChainProblem(
      context,
      failedBeforeContent ?? { kind: "unavailable", detail: "the route produced no response" },
    );

    context.trace.finish({ status: problem.status, detail: problem.message });

    const failed = composeProblemResponse(context.protocol, problem);

    return failed;
  }

  const body = createStreamBody(context, chunks, tapped, first.value);
  const streamed = new Response(body, { status: STATUS_OK, headers: STREAM_HEADERS });

  return streamed;
}

// why: a ping before any content would commit HTTP 200; pings are held back for a while, then sent so a long wait still keeps the harness's idle watchdog quiet (docs/wire-contracts.md)
async function skipLeadingPings(
  context: AnswerContext,
  chunks: AsyncGenerator<WireChunk>,
  tapped: TappedRun,
): Promise<IteratorResult<WireChunk>> {
  const clock = context.clock ?? Date.now;
  const holdUntil = clock() + (context.statusHoldMs ?? DEFAULT_STATUS_HOLD_MS);
  let next = await chunks.next();

  while (
    !next.done &&
    !next.value.commitsResponse &&
    tapped.lastFailure() === undefined &&
    clock() < holdUntil
  ) {
    next = await chunks.next();
  }

  return next;
}

function createStreamBody(
  context: AnswerContext,
  chunks: AsyncGenerator<WireChunk>,
  tapped: TappedRun,
  first: WireChunk,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let isFinished = false;
  const finish = (status: number, detail?: string) => {
    if (!isFinished) {
      isFinished = true;
      context.trace.finish({ status, detail });
    }
  };
  const send = (controller: ReadableStreamDefaultController<Uint8Array>, chunk: WireChunk) => {
    controller.enqueue(encoder.encode(chunk.bytes));

    if (chunk.commitsResponse) {
      context.run.markResponseSent();
    }
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      send(controller, first);
    },
    async pull(controller) {
      try {
        const next = await chunks.next();

        if (next.done) {
          const failure = tapped.lastFailure();
          const problem =
            failure === undefined ? undefined : describeChainProblem(context, failure);

          finish(problem?.status ?? STATUS_OK, problem?.message);
          controller.close();
          return;
        }

        send(controller, next.value);
      } catch (error) {
        finish(STATUS_INTERNAL, error instanceof Error ? error.message : "the stream failed");
        controller.error(error);
      }
    },
    cancel() {
      finish(STATUS_CLIENT_CLOSED, "the harness closed the connection");
      context.cancel();
    },
  });

  return body;
}

// why: when the chain failed because every entry is now cooling down, the harness gets 429 with retry-after, the same answer it gets when the route is cooling before it starts
function describeChainProblem(context: AnswerContext, failure: FallbackFailure): ProxyProblem {
  const problem = describeFallbackProblem(failure);
  const endings = context.entries.map((entry) => context.cooldowns.cooldownEndsAt(entry));
  const isAllCooling = endings.length > 0 && endings.every((endsAt) => endsAt !== undefined);
  const isLimitFailure = problem.code === "UPSTREAM_RATE_LIMITED" || problem.code === "UNAVAILABLE";

  if (!isAllCooling || !isLimitFailure) {
    return problem;
  }

  const now = (context.clock ?? Date.now)();
  const firstEnd = Math.min(...endings.map((endsAt) => endsAt ?? now));
  const cooling: ProxyProblem = {
    status: STATUS_TOO_MANY_REQUESTS,
    code: "ROUTE_COOLING_DOWN",
    message: problem.message,
    retryAfterSeconds: Math.max(1, Math.ceil((firstEnd - now) / MILLISECONDS_PER_SECOND)),
  };

  return cooling;
}

function tapFailures(run: FallbackRun): TappedRun {
  let lastFailure: FallbackFailure | undefined;

  async function* watch(): AsyncGenerator<FallbackEvent> {
    for await (const event of run.events) {
      if (!event.isOk) {
        lastFailure = event.error;
      }

      yield event;
    }
  }

  const tapped: TappedRun = {
    run: { events: watch(), markResponseSent: run.markResponseSent },
    lastFailure: () => lastFailure,
  };

  return tapped;
}

async function collectAnswer(context: AnswerContext): Promise<Response> {
  const collected = await collectFallback(context.run);

  if (!collected.isOk) {
    const problem = describeChainProblem(context, collected.error);

    context.trace.finish({ status: problem.status, detail: problem.message });

    const failed = composeProblemResponse(context.protocol, problem);

    return failed;
  }

  context.trace.finish({ status: STATUS_OK });

  const body = formatCollected(context, collected.response);
  const answered = Response.json(body, { status: STATUS_OK });

  return answered;
}

function formatCollected(
  context: AnswerContext,
  response: Parameters<typeof formatChatCompletion>[0],
): Record<string, unknown> {
  if (context.protocol === "anthropic-messages") {
    const anthropicBody = formatAnthropicResponse(response, context.conversation.displayModel);

    return anthropicBody;
  }

  if (context.protocol === "openai-chat") {
    const chatBody = formatChatCompletion(response, context.conversation.displayModel);

    return chatBody;
  }

  if (context.parsedResponses === undefined) {
    throw new Error("parsedResponses is required to format a Responses answer");
  }

  const responsesBody = formatResponses(response, context.parsedResponses);

  return responsesBody;
}

export type { AnswerContext };
export { answerConversation };
