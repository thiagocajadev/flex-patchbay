import type { InboundProtocol, StreamEvent } from "./conversation.contract.ts";
import type { FallbackFailure, FallbackRun } from "./fallback.engine.ts";
import { createAnthropicStream } from "./inbound.anthropic.ts";
import { createChatStream } from "./inbound.chat.ts";
import type { ParsedResponses } from "./inbound.responses.ts";
import { createResponsesStream } from "./inbound.responses.ts";
import { describeFallbackProblem } from "./proxy.errors.ts";

type WireChunk = { bytes: string; commitsResponse: boolean };
type WireSink = (bytes: string) => Promise<void>;
type WireEncoder = {
  push: (event: StreamEvent) => string;
  fail: (detail: string) => string;
  ping?: () => string;
};

type StreamContext = {
  protocol: InboundProtocol;
  displayModel: string;
  run: FallbackRun;
  parsedResponses?: ParsedResponses;
  heartbeatMs?: number;
};

const DEFAULT_HEARTBEAT_MS = 10_000;

async function writeInboundStream(context: StreamContext, send: WireSink): Promise<void> {
  for await (const chunk of renderInboundStream(context)) {
    await send(chunk.bytes);

    if (chunk.commitsResponse) {
      context.run.markResponseSent();
    }
  }
}

// why: message_start is held until content follows, so an error right after it can still fall back
async function* renderInboundStream(context: StreamContext): AsyncGenerator<WireChunk> {
  const encoder = selectEncoder(context);
  const iterator = context.run.events[Symbol.asyncIterator]();
  const heartbeatMs =
    encoder.ping === undefined ? undefined : (context.heartbeatMs ?? DEFAULT_HEARTBEAT_MS);
  let pending = iterator.next();
  let held = "";

  while (true) {
    const next = await nextWithHeartbeat(pending, heartbeatMs);

    if (next.kind === "heartbeat") {
      const pulse: WireChunk = { bytes: encoder.ping?.() ?? "", commitsResponse: false };

      yield pulse;
      continue;
    }

    if (next.result.done) {
      return;
    }

    const entry = next.result.value;

    if (entry.isOk && entry.event.type === "message_start") {
      held = encoder.push(entry.event);
      pending = iterator.next();
      continue;
    }

    const bytes = entry.isOk ? encoder.push(entry.event) : encoder.fail(failureDetail(entry.error));

    if (bytes !== "") {
      const chunk: WireChunk = { bytes: `${held}${bytes}`, commitsResponse: entry.isOk };

      held = "";
      yield chunk;
    }

    if (!entry.isOk) {
      return;
    }

    pending = iterator.next();
  }
}

function selectEncoder(context: StreamContext): WireEncoder {
  if (context.protocol === "anthropic-messages") {
    const encoder = createAnthropicStream(context.displayModel);

    return encoder;
  }

  if (context.protocol === "openai-chat") {
    const encoder = createChatStream(context.displayModel);

    return encoder;
  }

  if (context.parsedResponses === undefined) {
    throw new Error("parsedResponses is required for the Responses stream");
  }

  const encoder = createResponsesStream(context.parsedResponses);

  return encoder;
}

// why: past the status hold the error travels inside the stream, so it names every chain entry like the HTTP error does (Epic 6 review)
function failureDetail(failure: FallbackFailure): string {
  const detail = describeFallbackProblem(failure).message;

  return detail;
}

async function nextWithHeartbeat<Value>(
  pending: Promise<IteratorResult<Value>>,
  milliseconds: number | undefined,
): Promise<{ kind: "entry"; result: IteratorResult<Value> } | { kind: "heartbeat" }> {
  if (milliseconds === undefined) {
    const result = await pending;
    const entry = { kind: "entry" as const, result };

    return entry;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const heartbeat = new Promise<{ kind: "heartbeat" }>((resolve) => {
    timer = setTimeout(() => resolve({ kind: "heartbeat" }), milliseconds);
  });
  const next = await Promise.race([
    pending.then((result) => ({ kind: "entry" as const, result })),
    heartbeat,
  ]);

  if (timer !== undefined) {
    clearTimeout(timer);
  }

  return next;
}

export type { StreamContext, WireChunk, WireSink };
export { renderInboundStream, writeInboundStream };
