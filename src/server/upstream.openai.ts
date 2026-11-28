import type { StopReason, StreamEvent, Usage } from "./conversation.contract.ts";
import { parseJson, readPath, readString } from "./json.read.ts";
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
import { buildChatBody } from "./upstream.openai.body.ts";
import { joinUrl, requestUpstream } from "./upstream.post.ts";
import { readSseMessages } from "./upstream.sse.ts";

type ChatStreamState = {
  model: string;
  hasStarted: boolean;
  nextIndex: number;
  openTextIndex?: number;
  openReasoningIndex?: number;
  toolIndexes: ReadonlyMap<number, number>;
  finishReason?: string;
  usage: Usage;
};

type ChatStep = { state: ChatStreamState; entries: StreamEntry[]; isFailed: boolean };

type ChatTransition = { state: ChatStreamState; events: StreamEvent[] };

type DeltaPiece =
  | { kind: "text"; text: string }
  | { kind: "reasoning"; text: string }
  | { kind: "tool"; upstreamIndex: number; id?: string; name?: string; arguments: string };

const CHAT_PATH = "/chat/completions";
const DONE_MARKER = "[DONE]";
const STREAM_ERROR_STATUS = 500;
const TRUNCATED_CODE = "STREAM_TRUNCATED";
const MALFORMED_CODE = "STREAM_MALFORMED";

const STOP_REASONS: ReadonlyMap<string, StopReason> = new Map<string, StopReason>([
  ["stop", "end_turn"],
  ["length", "max_tokens"],
  ["model_length", "max_tokens"],
  ["tool_calls", "tool_use"],
  ["function_call", "tool_use"],
  ["content_filter", "refusal"],
]);

const sendOpenAiChat: UpstreamClient = async (call, transport) => {
  const context: FailureContext = {
    providerLabel: call.provider.label,
    secrets: [call.connection.apiKey],
  };
  const answer = await requestUpstream(
    {
      url: joinUrl(call.connection.baseUrl, CHAT_PATH),
      init: {
        method: "POST",
        // why: a provider without a key, such as a local Ollama, gets no Authorization header
        headers: {
          ...(call.connection.apiKey === ""
            ? {}
            : { authorization: `Bearer ${call.connection.apiKey}` }),
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify(buildChatBody(call.request, call.provider.id)),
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
    events: translateChatStream(answer.response.body, call, context),
  };

  return streaming;
};

async function* translateChatStream(
  body: ReadableStream<Uint8Array> | null,
  call: UpstreamCall,
  context: FailureContext,
): AsyncGenerator<StreamEntry> {
  let state = createChatState(call.request.model);

  try {
    for await (const message of readSseMessages(body ?? emptyBody())) {
      if (message.data === DONE_MARKER) {
        break;
      }

      const step = applyChatChunk(state, message.data, context);

      state = step.state;
      yield* step.entries;

      if (step.isFailed) {
        return;
      }
    }
  } catch (error) {
    yield { isOk: false, ...failureFromTransport(error, call.signal, context) };

    return;
  }

  yield* finishChatStream(state, context);
}

async function* emptyBody(): AsyncGenerator<Uint8Array> {}

function createChatState(model: string): ChatStreamState {
  const state: ChatStreamState = {
    model,
    hasStarted: false,
    nextIndex: 0,
    toolIndexes: new Map(),
    usage: { inputTokens: 0, outputTokens: 0 },
  };

  return state;
}

function applyChatChunk(
  state: ChatStreamState,
  payloadText: string,
  context: FailureContext,
): ChatStep {
  const chunk = parseJson(payloadText);

  if (typeof chunk !== "object" || chunk === null) {
    const malformed = failChatStream(
      state,
      failureFromBrokenStream(MALFORMED_CODE, "a chunk is not JSON", context),
    );

    return malformed;
  }

  const streamError = readPath(chunk, ["error"]) ?? readPath(chunk, ["choices", 0, "error"]);
  const finishReason = readString(chunk, ["choices", 0, "finish_reason"]);

  if (streamError !== undefined || finishReason === "error") {
    const status = readPath(streamError, ["code"]);
    const message =
      readString(streamError, ["message"]) ?? "the provider ended the stream with an error";
    const failure = failureFromStreamError(
      typeof status === "number" ? status : STREAM_ERROR_STATUS,
      { message },
      context,
    );
    const failed = failChatStream(state, failure);

    return failed;
  }

  const started = startMessage(state, chunk);
  const pieces = readDeltaPieces(chunk);
  const applied = applyPieces(started, pieces);
  const usage = readUsage(chunk) ?? applied.state.usage;
  const nextState: ChatStreamState = {
    ...applied.state,
    usage,
    finishReason: finishReason ?? applied.state.finishReason,
  };
  const step: ChatStep = {
    state: nextState,
    entries: applied.events.map((event) => ({ isOk: true, event })),
    isFailed: false,
  };

  return step;
}

function applyPieces(start: ChatTransition, pieces: readonly DeltaPiece[]): ChatTransition {
  let state = start.state;
  const events = [...start.events];

  for (const piece of pieces) {
    const next = applyPiece(state, piece);

    state = next.state;
    events.push(...next.events);
  }

  const applied: ChatTransition = { state, events };

  return applied;
}

function startMessage(state: ChatStreamState, chunk: object): ChatTransition {
  if (state.hasStarted) {
    const unchanged: ChatTransition = { state, events: [] };

    return unchanged;
  }

  const opening: StreamEvent = {
    type: "message_start",
    id: readString(chunk, ["id"]) ?? `chatcmpl-${crypto.randomUUID()}`,
    model: readString(chunk, ["model"]) ?? state.model,
    protocol: "openai-chat",
  };
  const started: ChatTransition = { state: { ...state, hasStarted: true }, events: [opening] };

  return started;
}

function readDeltaPieces(chunk: object): DeltaPiece[] {
  const delta = readPath(chunk, ["choices", 0, "delta"]);
  const reasoning = readString(delta, ["reasoning_content"]) ?? readString(delta, ["reasoning"]);
  const reasoningPieces: DeltaPiece[] =
    reasoning === undefined || reasoning === "" ? [] : [{ kind: "reasoning", text: reasoning }];
  const contentPieces = readContentPieces(readPath(delta, ["content"]));
  const toolPieces = readToolPieces(readPath(delta, ["tool_calls"]));
  const pieces = [...reasoningPieces, ...contentPieces, ...toolPieces];

  return pieces;
}

// why: Mistral streams its thinking as an array of chunks inside content (docs/wire-contracts.md)
function readContentPieces(content: unknown): DeltaPiece[] {
  if (typeof content === "string") {
    const text: DeltaPiece[] = content === "" ? [] : [{ kind: "text", text: content }];

    return text;
  }

  if (!Array.isArray(content)) {
    const empty: DeltaPiece[] = [];

    return empty;
  }

  const pieces = content.flatMap((part) => readContentPart(part));
  const nonEmpty = pieces.filter((piece) => piece.kind === "tool" || piece.text !== "");

  return nonEmpty;
}

function readContentPart(part: unknown): DeltaPiece[] {
  const partType = readString(part, ["type"]);

  if (partType === "text") {
    const text: DeltaPiece[] = [{ kind: "text", text: readString(part, ["text"]) ?? "" }];

    return text;
  }

  const thinking = partType === "thinking" ? readPath(part, ["thinking"]) : undefined;
  const reasoning: DeltaPiece[] = Array.isArray(thinking)
    ? [
        {
          kind: "reasoning",
          text: thinking.map((inner) => readString(inner, ["text"]) ?? "").join(""),
        },
      ]
    : [];

  return reasoning;
}

function readToolPieces(toolCalls: unknown): DeltaPiece[] {
  if (!Array.isArray(toolCalls)) {
    const empty: DeltaPiece[] = [];

    return empty;
  }

  const pieces: DeltaPiece[] = toolCalls.map((toolCall, position) => {
    const upstreamIndex = readPath(toolCall, ["index"]);

    const piece: DeltaPiece = {
      kind: "tool",
      upstreamIndex: typeof upstreamIndex === "number" ? upstreamIndex : position,
      id: readString(toolCall, ["id"]),
      name: readString(toolCall, ["function", "name"]),
      arguments: readString(toolCall, ["function", "arguments"]) ?? "",
    };

    return piece;
  });

  return pieces;
}

function applyPiece(state: ChatStreamState, piece: DeltaPiece): ChatTransition {
  if (piece.kind === "tool") {
    const tool = applyToolPiece(state, piece);

    return tool;
  }

  const ownIndex = piece.kind === "text" ? state.openTextIndex : state.openReasoningIndex;
  const otherIndex = piece.kind === "text" ? state.openReasoningIndex : state.openTextIndex;
  const closing: StreamEvent[] =
    otherIndex === undefined ? [] : [{ type: "part_end", index: otherIndex }];
  const index = ownIndex ?? state.nextIndex;
  const delta: StreamEvent =
    piece.kind === "text"
      ? { type: "text_delta", index, text: piece.text }
      : { type: "reasoning_delta", index, text: piece.text };
  const nextState: ChatStreamState = {
    ...state,
    nextIndex: ownIndex === undefined ? state.nextIndex + 1 : state.nextIndex,
    openTextIndex: piece.kind === "text" ? index : undefined,
    openReasoningIndex: piece.kind === "reasoning" ? index : undefined,
  };
  const applied: ChatTransition = { state: nextState, events: [...closing, delta] };

  return applied;
}

function applyToolPiece(
  state: ChatStreamState,
  piece: Extract<DeltaPiece, { kind: "tool" }>,
): ChatTransition {
  const knownIndex = state.toolIndexes.get(piece.upstreamIndex);
  const index = knownIndex ?? state.nextIndex;
  const closing = closeProseParts(state);
  const opening: StreamEvent[] =
    knownIndex === undefined
      ? [
          {
            type: "tool_call_start",
            index,
            id: piece.id ?? `call_${crypto.randomUUID()}`,
            name: piece.name ?? "",
          },
        ]
      : [];
  const argumentsDelta: StreamEvent[] =
    piece.arguments === "" ? [] : [{ type: "tool_call_delta", index, inputJson: piece.arguments }];
  const toolIndexes = new Map(state.toolIndexes).set(piece.upstreamIndex, index);
  const nextState: ChatStreamState = {
    ...state,
    nextIndex: knownIndex === undefined ? state.nextIndex + 1 : state.nextIndex,
    openTextIndex: undefined,
    openReasoningIndex: undefined,
    toolIndexes,
  };
  const applied: ChatTransition = {
    state: nextState,
    events: [...closing, ...opening, ...argumentsDelta],
  };

  return applied;
}

function closeProseParts(state: ChatStreamState): StreamEvent[] {
  const openIndexes = [state.openTextIndex, state.openReasoningIndex].filter(
    (index): index is number => index !== undefined,
  );
  const closing: StreamEvent[] = openIndexes.map((index) => ({ type: "part_end", index }));

  return closing;
}

function readUsage(chunk: object): Usage | undefined {
  const usage = readPath(chunk, ["usage"]);
  const inputTokens = readPath(usage, ["prompt_tokens"]);
  const outputTokens = readPath(usage, ["completion_tokens"]);

  if (typeof inputTokens !== "number" || typeof outputTokens !== "number") {
    return undefined;
  }

  const cacheReadTokens = readPath(usage, ["prompt_tokens_details", "cached_tokens"]);
  const reasoningTokens = readPath(usage, ["completion_tokens_details", "reasoning_tokens"]);
  const counted: Usage = {
    inputTokens,
    outputTokens,
    ...(typeof cacheReadTokens === "number" ? { cacheReadTokens } : {}),
    ...(typeof reasoningTokens === "number" ? { reasoningTokens } : {}),
  };

  return counted;
}

function* finishChatStream(
  state: ChatStreamState,
  context: FailureContext,
): Generator<StreamEntry> {
  if (!state.hasStarted || state.finishReason === undefined) {
    yield {
      isOk: false,
      ...failureFromBrokenStream(
        TRUNCATED_CODE,
        "the stream ended before a finish reason",
        context,
      ),
    };

    return;
  }

  const openIndexes = [
    state.openTextIndex,
    state.openReasoningIndex,
    ...state.toolIndexes.values(),
  ].filter((index): index is number => index !== undefined);
  const hasToolCall = state.toolIndexes.size > 0;
  const mappedReason = STOP_REASONS.get(state.finishReason) ?? "end_turn";
  const stopReason: StopReason =
    hasToolCall && mappedReason === "end_turn" ? "tool_use" : mappedReason;

  for (const index of openIndexes.sort((left, right) => left - right)) {
    yield { isOk: true, event: { type: "part_end", index } };
  }

  yield { isOk: true, event: { type: "message_end", stopReason, usage: state.usage } };
}

function failChatStream(state: ChatStreamState, error: UpstreamError): ChatStep {
  const failed: ChatStep = { state, entries: [{ isOk: false, ...error }], isFailed: true };

  return failed;
}

export { sendOpenAiChat };
