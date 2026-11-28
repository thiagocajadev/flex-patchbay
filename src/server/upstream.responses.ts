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
import { joinUrl, requestUpstream } from "./upstream.post.ts";
import { buildResponsesBody } from "./upstream.responses.body.ts";
import { readSseMessages } from "./upstream.sse.ts";

type OpenPart = { index: number; outputIndex: number; hasArguments: boolean };

type ResponsesStreamState = {
  model: string;
  hasStarted: boolean;
  nextIndex: number;
  parts: ReadonlyMap<string, OpenPart>;
  hasToolCall: boolean;
  ending?: { stopReason: StopReason; usage: Usage };
};

type Transition = { state: ResponsesStreamState; events: StreamEvent[] };

type ResponsesStep = { state: ResponsesStreamState; entries: StreamEntry[]; isDone: boolean };

type EventReader = (
  state: ResponsesStreamState,
  payload: object,
  context: FailureContext,
) => ResponsesStep;

const RESPONSES_PATH = "/responses";
const STREAM_ERROR_STATUS = 500;
const TRUNCATED_CODE = "STREAM_TRUNCATED";
const MALFORMED_CODE = "STREAM_MALFORMED";
const EMPTY_USAGE: Usage = { inputTokens: 0, outputTokens: 0 };

// why: a stream error names a code, not a status; these codes map to the status the fallback policy reads, so a quota rests the provider and a rate limit the entry
const STREAM_ERROR_STATUSES: ReadonlyMap<string, number> = new Map([
  ["invalid_api_key", 401],
  ["rate_limit_exceeded", 429],
  ["insufficient_quota", 429],
  ["invalid_prompt", 400],
  ["context_length_exceeded", 400],
]);

const INCOMPLETE_REASONS: ReadonlyMap<string, StopReason> = new Map<string, StopReason>([
  ["max_output_tokens", "max_tokens"],
  ["content_filter", "refusal"],
]);

const EVENT_READERS: ReadonlyMap<string, EventReader> = new Map<string, EventReader>([
  ["response.created", (state, payload) => toStep(startMessage(state, payload))],
  ["response.output_item.added", (state, payload) => toStep(openOutput(state, payload))],
  ["response.output_text.delta", (state, payload) => toStep(appendProse(state, payload, "text"))],
  [
    "response.reasoning_summary_text.delta",
    (state, payload) => toStep(appendProse(state, payload, "reasoning")),
  ],
  [
    "response.function_call_arguments.delta",
    (state, payload) => toStep(appendArguments(state, payload)),
  ],
  ["response.output_item.done", (state, payload) => toStep(closeOutput(state, payload))],
  ["response.completed", (state, payload) => endStream(state, payload, "end_turn")],
  ["response.incomplete", (state, payload) => endIncomplete(state, payload)],
  [
    "response.failed",
    (state, payload, context) => failFromPayload(state, payload, ["response", "error"], context),
  ],
  ["error", (state, payload, context) => failFromPayload(state, payload, [], context)],
]);

const sendOpenAiResponses: UpstreamClient = async (call, transport) => {
  const context: FailureContext = {
    providerLabel: call.provider.label,
    secrets: [call.connection.apiKey],
  };
  const answer = await requestUpstream(
    {
      url: joinUrl(call.connection.baseUrl, RESPONSES_PATH),
      init: {
        method: "POST",
        headers: {
          ...(call.connection.apiKey === ""
            ? {}
            : { authorization: `Bearer ${call.connection.apiKey}` }),
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify(buildResponsesBody(call.request)),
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
    events: translateResponsesStream(answer.response.body, call, context),
  };

  return streaming;
};

async function* translateResponsesStream(
  body: ReadableStream<Uint8Array> | null,
  call: UpstreamCall,
  context: FailureContext,
): AsyncGenerator<StreamEntry> {
  let state = createResponsesState(call.request.model);

  try {
    for await (const message of readSseMessages(body ?? emptyBody())) {
      const step = applyResponsesEvent(state, message.data, context);

      state = step.state;
      yield* step.entries;

      if (step.isDone) {
        return;
      }
    }
  } catch (error) {
    yield { isOk: false, ...failureFromTransport(error, call.signal, context) };

    return;
  }

  yield {
    isOk: false,
    ...failureFromBrokenStream(
      TRUNCATED_CODE,
      "the stream ended before response.completed",
      context,
    ),
  };
}

async function* emptyBody(): AsyncGenerator<Uint8Array> {}

function createResponsesState(model: string): ResponsesStreamState {
  const state: ResponsesStreamState = {
    model,
    hasStarted: false,
    nextIndex: 0,
    parts: new Map(),
    hasToolCall: false,
  };

  return state;
}

// why: an event the client does not use, such as response.in_progress or a content_part event, changes nothing
function applyResponsesEvent(
  state: ResponsesStreamState,
  payloadText: string,
  context: FailureContext,
): ResponsesStep {
  const payload = parseJson(payloadText);

  if (typeof payload !== "object" || payload === null) {
    const malformed = failStream(
      state,
      failureFromBrokenStream(MALFORMED_CODE, "an event is not JSON", context),
    );

    return malformed;
  }

  const reader = EVENT_READERS.get(readString(payload, ["type"]) ?? "");
  const step =
    reader === undefined ? toStep({ state, events: [] }) : reader(state, payload, context);

  return step;
}

function startMessage(state: ResponsesStreamState, payload: object): Transition {
  if (state.hasStarted) {
    const unchanged = { state, events: [] };

    return unchanged;
  }

  const opening: StreamEvent = {
    type: "message_start",
    id: readString(payload, ["response", "id"]) ?? `resp_${crypto.randomUUID()}`,
    model: readString(payload, ["response", "model"]) ?? state.model,
    protocol: "openai-responses",
  };
  const started = { state: { ...state, hasStarted: true }, events: [opening] };

  return started;
}

function openOutput(state: ResponsesStreamState, payload: object): Transition {
  const started = startMessage(state, payload);
  const outputEntry = readPath(payload, ["item"]);

  if (readString(outputEntry, ["type"]) !== "function_call") {
    return started;
  }

  const outputIndex = readOutputIndex(payload);
  const index = started.state.nextIndex;
  const opening: StreamEvent = {
    type: "tool_call_start",
    index,
    id: readString(outputEntry, ["call_id"]) ?? `call_${crypto.randomUUID()}`,
    name: readString(outputEntry, ["name"]) ?? "",
  };
  const parts = new Map(started.state.parts).set(toolKey(outputIndex), {
    index,
    outputIndex,
    hasArguments: false,
  });
  const opened = {
    state: { ...started.state, nextIndex: index + 1, parts, hasToolCall: true },
    events: [...started.events, opening],
  };

  return opened;
}

function appendProse(
  state: ResponsesStreamState,
  payload: object,
  kind: "text" | "reasoning",
): Transition {
  const started = startMessage(state, payload);
  const text = readString(payload, ["delta"]) ?? "";
  const outputIndex = readOutputIndex(payload);
  const subIndex = readPath(payload, [kind === "text" ? "content_index" : "summary_index"]);
  const key = `${kind}:${outputIndex}:${typeof subIndex === "number" ? subIndex : 0}`;
  const known = started.state.parts.get(key);
  const index = known?.index ?? started.state.nextIndex;
  const parts =
    known === undefined
      ? new Map(started.state.parts).set(key, { index, outputIndex, hasArguments: false })
      : started.state.parts;
  const delta: StreamEvent =
    kind === "text"
      ? { type: "text_delta", index, text }
      : { type: "reasoning_delta", index, text };
  const appended = {
    state: {
      ...started.state,
      nextIndex: known === undefined ? index + 1 : started.state.nextIndex,
      parts,
    },
    events: text === "" ? started.events : [...started.events, delta],
  };

  return appended;
}

function appendArguments(state: ResponsesStreamState, payload: object): Transition {
  const key = toolKey(readOutputIndex(payload));
  const part = state.parts.get(key);
  const inputJson = readString(payload, ["delta"]) ?? "";

  if (part === undefined || inputJson === "") {
    const unchanged = { state, events: [] };

    return unchanged;
  }

  const parts = new Map(state.parts).set(key, { ...part, hasArguments: true });
  const appended = {
    state: { ...state, parts },
    events: [{ type: "tool_call_delta" as const, index: part.index, inputJson }],
  };

  return appended;
}

// why: a function call whose arguments came only in output_item.done still reaches the client whole
function closeOutput(state: ResponsesStreamState, payload: object): Transition {
  const outputIndex = readOutputIndex(payload);
  const tool = state.parts.get(toolKey(outputIndex));
  const lateArguments = readString(payload, ["item", "arguments"]) ?? "";
  const argumentEvents: StreamEvent[] =
    tool !== undefined && !tool.hasArguments && lateArguments !== ""
      ? [{ type: "tool_call_delta", index: tool.index, inputJson: lateArguments }]
      : [];
  const closing = [...state.parts.values()]
    .filter((part) => part.outputIndex === outputIndex)
    .sort((left, right) => left.index - right.index);
  const parts = new Map([...state.parts].filter(([, part]) => part.outputIndex !== outputIndex));
  const closed = {
    state: { ...state, parts },
    events: [
      ...argumentEvents,
      ...closing.map((part) => ({ type: "part_end" as const, index: part.index })),
    ],
  };

  return closed;
}

function endIncomplete(state: ResponsesStreamState, payload: object): ResponsesStep {
  const reason = readString(payload, ["response", "incomplete_details", "reason"]) ?? "";
  const ended = endStream(state, payload, INCOMPLETE_REASONS.get(reason) ?? "max_tokens");

  return ended;
}

function endStream(
  state: ResponsesStreamState,
  payload: object,
  finishedAs: StopReason,
): ResponsesStep {
  const started = startMessage(state, payload);
  const stopReason: StopReason =
    started.state.hasToolCall && finishedAs === "end_turn" ? "tool_use" : finishedAs;
  const closing = [...started.state.parts.values()]
    .sort((left, right) => left.index - right.index)
    .map((part) => ({ type: "part_end" as const, index: part.index }));
  const ending: StreamEvent = {
    type: "message_end",
    stopReason,
    usage: readUsage(payload) ?? EMPTY_USAGE,
  };
  const events = [...started.events, ...closing, ending];
  const ended: ResponsesStep = {
    state: { ...started.state, parts: new Map() },
    entries: events.map((event) => ({ isOk: true, event })),
    isDone: true,
  };

  return ended;
}

function readUsage(payload: object): Usage | undefined {
  const usage = readPath(payload, ["response", "usage"]);
  const inputTokens = readPath(usage, ["input_tokens"]);
  const outputTokens = readPath(usage, ["output_tokens"]);

  if (typeof inputTokens !== "number" || typeof outputTokens !== "number") {
    return undefined;
  }

  const cacheReadTokens = readPath(usage, ["input_tokens_details", "cached_tokens"]);
  const reasoningTokens = readPath(usage, ["output_tokens_details", "reasoning_tokens"]);
  const counted: Usage = {
    inputTokens,
    outputTokens,
    ...(typeof cacheReadTokens === "number" ? { cacheReadTokens } : {}),
    ...(typeof reasoningTokens === "number" ? { reasoningTokens } : {}),
  };

  return counted;
}

function failFromPayload(
  state: ResponsesStreamState,
  payload: object,
  errorPath: readonly string[],
  context: FailureContext,
): ResponsesStep {
  const error = errorPath.length === 0 ? payload : readPath(payload, [...errorPath]);
  const code = readString(error, ["code"]);
  const message = readString(error, ["message"]) ?? "the provider ended the stream with an error";
  const status = STREAM_ERROR_STATUSES.get(code ?? "") ?? STREAM_ERROR_STATUS;
  const failure = failureFromStreamError(
    status,
    code === undefined ? { message } : { message, code },
    context,
  );
  const failed = failStream(state, failure);

  return failed;
}

function failStream(state: ResponsesStreamState, error: UpstreamError): ResponsesStep {
  const failed: ResponsesStep = { state, entries: [{ isOk: false, ...error }], isDone: true };

  return failed;
}

function toStep(transition: Transition): ResponsesStep {
  const step: ResponsesStep = {
    state: transition.state,
    entries: transition.events.map((event) => ({ isOk: true, event })),
    isDone: false,
  };

  return step;
}

function readOutputIndex(payload: object): number {
  const outputIndex = readPath(payload, ["output_index"]);
  const index = typeof outputIndex === "number" ? outputIndex : 0;

  return index;
}

function toolKey(outputIndex: number): string {
  const key = `tool:${outputIndex}`;

  return key;
}

export { sendOpenAiResponses };
