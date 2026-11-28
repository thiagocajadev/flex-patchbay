import type { StopReason, StreamEvent, Usage } from "./conversation.contract.ts";
import { parseJson, readNumber, readPath, readString } from "./json.read.ts";
import { buildMessagesBody } from "./upstream.anthropic.body.ts";
import type {
  StreamEntry,
  UpstreamCall,
  UpstreamClient,
  UpstreamError,
} from "./upstream.contract.ts";
import {
  type FailureContext,
  failureFromBrokenStream,
  failureFromStreamError,
  failureFromTransport,
} from "./upstream.failure.ts";
import { joinUrl, requestUpstream } from "./upstream.post.ts";
import { readSseMessages } from "./upstream.sse.ts";

type BlockKind = "text" | "reasoning" | "redacted" | "tool" | "skipped";

type MessagesStreamState = {
  hasEnded: boolean;
  blockKinds: ReadonlyMap<number, BlockKind>;
  stopReason: StopReason;
  usage: Usage;
};

type DeltaBuilder = (index: number, delta: unknown) => StreamEvent;

type MessagesStep = { state: MessagesStreamState; entries: StreamEntry[]; isFailed: boolean };

const MESSAGES_PATH = "/v1/messages";
const ANTHROPIC_VERSION = "2026-10-21";
const TRUNCATED_CODE = "STREAM_TRUNCATED";
const MALFORMED_CODE = "STREAM_MALFORMED";
const DEFAULT_ERROR_STATUS = 500;

const STOP_REASONS: ReadonlyMap<string, StopReason> = new Map<string, StopReason>([
  ["end_turn", "end_turn"],
  ["pause_turn", "end_turn"],
  ["max_tokens", "max_tokens"],
  ["model_context_window_exceeded", "max_tokens"],
  ["stop_sequence", "stop_sequence"],
  ["tool_use", "tool_use"],
  ["refusal", "refusal"],
]);

const ERROR_TYPE_STATUSES: ReadonlyMap<string, number> = new Map([
  ["invalid_request_error", 400],
  ["authentication_error", 401],
  ["billing_error", 402],
  ["permission_error", 403],
  ["not_found_error", 404],
  ["rate_limit_error", 429],
  ["api_error", 500],
  ["timeout_error", 504],
  ["overloaded_error", 529],
]);

const BLOCK_KINDS: ReadonlyMap<string, BlockKind> = new Map<string, BlockKind>([
  ["text", "text"],
  ["thinking", "reasoning"],
  ["redacted_thinking", "redacted"],
  ["tool_use", "tool"],
]);

const DELTA_BUILDERS: ReadonlyMap<string, DeltaBuilder> = new Map<string, DeltaBuilder>([
  [
    "text_delta",
    (index, delta) => ({ type: "text_delta", index, text: readString(delta, ["text"]) ?? "" }),
  ],
  [
    "thinking_delta",
    (index, delta) => ({
      type: "reasoning_delta",
      index,
      text: readString(delta, ["thinking"]) ?? "",
    }),
  ],
  [
    "signature_delta",
    (index, delta) => ({
      type: "reasoning_delta",
      index,
      text: "",
      signature: readString(delta, ["signature"]),
    }),
  ],
  [
    "input_json_delta",
    (index, delta) => ({
      type: "tool_call_delta",
      index,
      inputJson: readString(delta, ["partial_json"]) ?? "",
    }),
  ],
]);

const sendAnthropicMessages: UpstreamClient = async (call, transport) => {
  const context: FailureContext = {
    providerLabel: call.provider.label,
    secrets: [call.connection.apiKey],
  };
  const answer = await requestUpstream(
    {
      url: joinUrl(call.connection.baseUrl, MESSAGES_PATH),
      init: {
        method: "POST",
        headers: {
          ...(call.connection.apiKey === "" ? {} : { "x-api-key": call.connection.apiKey }),
          "anthropic-version": ANTHROPIC_VERSION,
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify(buildMessagesBody(call.request)),
      },
      signal: call.signal,
    },
    transport,
    context,
  );

  if (!answer.isOk) {
    return answer;
  }

  const streaming = {
    isOk: true as const,
    events: translateMessagesStream(answer.response.body, call, context),
  };

  return streaming;
};

async function* translateMessagesStream(
  body: ReadableStream<Uint8Array> | null,
  call: UpstreamCall,
  context: FailureContext,
): AsyncGenerator<StreamEntry> {
  let state = createMessagesState();

  try {
    for await (const message of readSseMessages(body ?? emptyBody())) {
      const step = applyMessagesEvent(state, message.data, context);

      state = step.state;
      yield* step.entries;

      if (step.isFailed || state.hasEnded) {
        return;
      }
    }
  } catch (error) {
    yield { isOk: false, ...failureFromTransport(error, call.signal, context) };

    return;
  }

  yield {
    isOk: false,
    ...failureFromBrokenStream(TRUNCATED_CODE, "the stream ended before message_stop", context),
  };
}

async function* emptyBody(): AsyncGenerator<Uint8Array> {}

function createMessagesState(): MessagesStreamState {
  const state: MessagesStreamState = {
    hasEnded: false,
    blockKinds: new Map(),
    stopReason: "end_turn",
    usage: { inputTokens: 0, outputTokens: 0 },
  };

  return state;
}

function applyMessagesEvent(
  state: MessagesStreamState,
  payloadText: string,
  context: FailureContext,
): MessagesStep {
  const payload = parseJson(payloadText);
  const eventType = readString(payload, ["type"]);

  switch (eventType) {
    case undefined:
      return failMessagesStream(
        state,
        failureFromBrokenStream(MALFORMED_CODE, "an event is not JSON", context),
      );
    case "message_start":
      return startMessage(state, payload);
    case "content_block_start":
      return startBlock(state, payload);
    case "content_block_delta":
      return applyBlockDelta(state, payload);
    case "content_block_stop":
      return stopBlock(state, payload);
    case "message_delta":
      return applyMessageDelta(state, payload);
    case "message_stop":
      return endMessage(state);
    case "error":
      return failMessagesStream(state, describeStreamError(payload, context));
    default:
      return emit(state, []);
  }
}

function startMessage(state: MessagesStreamState, payload: unknown): MessagesStep {
  const usage = mergeUsage(state.usage, readPath(payload, ["message", "usage"]));
  const opening: StreamEvent = {
    type: "message_start",
    id: readString(payload, ["message", "id"]) ?? `msg_${crypto.randomUUID()}`,
    model: readString(payload, ["message", "model"]) ?? "",
    protocol: "anthropic-messages",
    usage,
  };
  const nextState: MessagesStreamState = {
    ...state,
    usage,
  };
  const started = emit(nextState, [opening]);

  return started;
}

// why: an empty first delta opens the part, so a block that never streams text still closes cleanly
function startBlock(state: MessagesStreamState, payload: unknown): MessagesStep {
  const index = readNumber(payload, ["index"]) ?? state.blockKinds.size;
  const blockType = readString(payload, ["content_block", "type"]) ?? "";
  const kind = BLOCK_KINDS.get(blockType) ?? "skipped";
  const nextState: MessagesStreamState = {
    ...state,
    blockKinds: new Map(state.blockKinds).set(index, kind),
  };
  const openingByKind: Record<BlockKind, StreamEvent[]> = {
    text: [
      { type: "text_delta", index, text: readString(payload, ["content_block", "text"]) ?? "" },
    ],
    reasoning: [
      {
        type: "reasoning_delta",
        index,
        text: readString(payload, ["content_block", "thinking"]) ?? "",
      },
    ],
    redacted: [
      {
        type: "redacted_reasoning",
        index,
        data: readString(payload, ["content_block", "data"]) ?? "",
      },
    ],
    tool: [
      {
        type: "tool_call_start",
        index,
        id: readString(payload, ["content_block", "id"]) ?? `toolu_${crypto.randomUUID()}`,
        name: readString(payload, ["content_block", "name"]) ?? "",
      },
    ],
    skipped: [],
  };
  const started = emit(nextState, openingByKind[kind]);

  return started;
}

function applyBlockDelta(state: MessagesStreamState, payload: unknown): MessagesStep {
  const index = readNumber(payload, ["index"]) ?? -1;
  const kind = state.blockKinds.get(index);
  const deltaType = readString(payload, ["delta", "type"]);
  const deltaEvents = mapBlockDelta(index, deltaType, readPath(payload, ["delta"]));
  const events = kind === undefined || kind === "skipped" ? [] : deltaEvents;
  const applied = emit(state, events);

  return applied;
}

function mapBlockDelta(
  index: number,
  deltaType: string | undefined,
  delta: unknown,
): StreamEvent[] {
  const buildDelta = DELTA_BUILDERS.get(deltaType ?? "");
  const events = buildDelta === undefined ? [] : [buildDelta(index, delta)];

  return events;
}

function stopBlock(state: MessagesStreamState, payload: unknown): MessagesStep {
  const index = readNumber(payload, ["index"]) ?? -1;
  const kind = state.blockKinds.get(index);
  const events: StreamEvent[] =
    kind === undefined || kind === "skipped" ? [] : [{ type: "part_end", index }];
  const stopped = emit(state, events);

  return stopped;
}

function applyMessageDelta(state: MessagesStreamState, payload: unknown): MessagesStep {
  const upstreamReason = readString(payload, ["delta", "stop_reason"]);
  const stopReason =
    upstreamReason === undefined
      ? state.stopReason
      : (STOP_REASONS.get(upstreamReason) ?? "end_turn");
  const nextState: MessagesStreamState = {
    ...state,
    stopReason,
    usage: mergeUsage(state.usage, readPath(payload, ["usage"])),
  };
  const applied = emit(nextState, []);

  return applied;
}

function endMessage(state: MessagesStreamState): MessagesStep {
  const closing: StreamEvent = {
    type: "message_end",
    stopReason: state.stopReason,
    usage: state.usage,
  };
  const ended = emit({ ...state, hasEnded: true }, [closing]);

  return ended;
}

// why: message_delta usage is cumulative, so a later count replaces the earlier one
function mergeUsage(current: Usage, upstream: unknown): Usage {
  const inputTokens = readNumber(upstream, ["input_tokens"]) ?? current.inputTokens;
  const outputTokens = readNumber(upstream, ["output_tokens"]) ?? current.outputTokens;
  const cacheReadTokens =
    readNumber(upstream, ["cache_read_input_tokens"]) ?? current.cacheReadTokens;
  const cacheWriteTokens =
    readNumber(upstream, ["cache_creation_input_tokens"]) ?? current.cacheWriteTokens;
  const merged: Usage = {
    inputTokens,
    outputTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
  };

  return merged;
}

function describeStreamError(payload: unknown, context: FailureContext): UpstreamError {
  const errorType = readString(payload, ["error", "type"]) ?? "";
  const message = readString(payload, ["error", "message"]) ?? "the provider sent an error event";
  const status = ERROR_TYPE_STATUSES.get(errorType) ?? DEFAULT_ERROR_STATUS;
  const described = failureFromStreamError(status, { message, code: errorType }, context);

  return described;
}

function emit(state: MessagesStreamState, events: readonly StreamEvent[]): MessagesStep {
  const step: MessagesStep = {
    state,
    entries: events.map((event) => ({ isOk: true, event })),
    isFailed: false,
  };

  return step;
}

function failMessagesStream(state: MessagesStreamState, error: UpstreamError): MessagesStep {
  const failed: MessagesStep = { state, entries: [{ isOk: false, ...error }], isFailed: true };

  return failed;
}

export { ANTHROPIC_VERSION, sendAnthropicMessages };
