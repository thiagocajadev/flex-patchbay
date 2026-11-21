import type {
  AssistantPart,
  ConversationResponse,
  StreamEvent,
  UpstreamProtocol,
} from "./conversation.contract.ts";

type StreamFailure = { reason: string; index?: number };

type StreamResult<Value> = { isOk: true; value: Value } | { isOk: false; error: StreamFailure };

type PartDraft =
  | { kind: "text"; text: string; isClosed: boolean }
  | { kind: "reasoning"; text: string; signature?: string; isClosed: boolean }
  | { kind: "redacted_reasoning"; data: string; isClosed: boolean }
  | { kind: "tool_call"; id: string; name: string; inputJson: string; isClosed: boolean };

type PartEvent = Extract<
  StreamEvent,
  {
    type:
      | "text_delta"
      | "reasoning_delta"
      | "redacted_reasoning"
      | "tool_call_start"
      | "tool_call_delta"
      | "part_end";
  }
>;

type MessageEnd = Extract<StreamEvent, { type: "message_end" }>;

type PartKind = PartDraft["kind"];

type TextDelta = { index: number; kind: "text" | "reasoning"; text: string };

function collectStream(events: readonly StreamEvent[]): StreamResult<ConversationResponse> {
  const [opening, ...rest] = events;
  const closing = rest.at(-1);

  if (opening?.type !== "message_start") {
    return failStream("the stream does not open with message_start");
  }

  if (closing?.type !== "message_end") {
    return failStream("the stream does not close with message_end");
  }

  const partsResult = collectParts(rest.slice(0, -1));

  if (!partsResult.isOk) {
    return partsResult;
  }

  const response = finishResponse(partsResult.value, opening.protocol, {
    id: opening.id,
    model: opening.model,
    closing,
  });

  return response;
}

function collectParts(events: readonly StreamEvent[]): StreamResult<Map<number, PartDraft>> {
  const parts = new Map<number, PartDraft>();

  for (const event of events) {
    if (event.type === "message_start" || event.type === "message_end") {
      return failStream(`${event.type} appears in the middle of the stream`);
    }

    const failure = applyPartEvent(parts, event);

    if (failure !== undefined) {
      const failed: StreamResult<Map<number, PartDraft>> = { isOk: false, error: failure };

      return failed;
    }
  }

  const collected: StreamResult<Map<number, PartDraft>> = { isOk: true, value: parts };

  return collected;
}

function applyPartEvent(
  parts: Map<number, PartDraft>,
  event: PartEvent,
): StreamFailure | undefined {
  switch (event.type) {
    case "text_delta":
      return appendText(parts, { index: event.index, kind: "text", text: event.text });
    case "reasoning_delta":
      return appendReasoning(parts, event);
    case "redacted_reasoning":
      return startRedactedReasoning(parts, event);
    case "tool_call_start":
      return startToolCall(parts, event);
    case "tool_call_delta":
      return appendToolInput(parts, event.index, event.inputJson);
    case "part_end":
      return closePart(parts, event.index);
  }
}

function appendText(parts: Map<number, PartDraft>, delta: TextDelta): StreamFailure | undefined {
  const { index, kind, text } = delta;
  const existing = parts.get(index);

  if (existing === undefined) {
    parts.set(index, { kind, text, isClosed: false });

    return undefined;
  }

  const failure = describeMismatch(existing, index, kind);

  if (failure !== undefined) {
    return failure;
  }

  if (existing.kind === "text" || existing.kind === "reasoning") {
    existing.text = `${existing.text}${text}`;
  }

  return undefined;
}

function appendReasoning(
  parts: Map<number, PartDraft>,
  event: Extract<StreamEvent, { type: "reasoning_delta" }>,
): StreamFailure | undefined {
  const failure = appendText(parts, {
    index: event.index,
    kind: "reasoning",
    text: event.text,
  });
  const part = parts.get(event.index);

  if (failure === undefined && part?.kind === "reasoning" && event.signature !== undefined) {
    part.signature = `${part.signature ?? ""}${event.signature}`;
  }

  return failure;
}

function startRedactedReasoning(
  parts: Map<number, PartDraft>,
  event: Extract<StreamEvent, { type: "redacted_reasoning" }>,
): StreamFailure | undefined {
  if (parts.has(event.index)) {
    const reusedIndex = {
      reason: "redacted_reasoning reuses an index already open",
      index: event.index,
    };

    return reusedIndex;
  }

  parts.set(event.index, { kind: "redacted_reasoning", data: event.data, isClosed: false });

  return undefined;
}

function startToolCall(
  parts: Map<number, PartDraft>,
  event: Extract<StreamEvent, { type: "tool_call_start" }>,
): StreamFailure | undefined {
  if (parts.has(event.index)) {
    const reusedIndex = {
      reason: "tool_call_start reuses an index already open",
      index: event.index,
    };

    return reusedIndex;
  }

  parts.set(event.index, {
    kind: "tool_call",
    id: event.id,
    name: event.name,
    inputJson: "",
    isClosed: false,
  });

  return undefined;
}

function appendToolInput(
  parts: Map<number, PartDraft>,
  index: number,
  inputJson: string,
): StreamFailure | undefined {
  const existing = parts.get(index);

  if (existing === undefined) {
    const unknownIndex = { reason: "tool_call_delta arrives before tool_call_start", index };

    return unknownIndex;
  }

  const failure = describeMismatch(existing, index, "tool_call");

  if (failure === undefined && existing.kind === "tool_call") {
    existing.inputJson = `${existing.inputJson}${inputJson}`;
  }

  return failure;
}

function closePart(parts: Map<number, PartDraft>, index: number): StreamFailure | undefined {
  const existing = parts.get(index);

  if (existing === undefined) {
    const unknownIndex = { reason: "part_end closes an index that never opened", index };

    return unknownIndex;
  }

  if (existing.isClosed) {
    const closedTwice = { reason: "part_end closes an index already closed", index };

    return closedTwice;
  }

  existing.isClosed = true;

  return undefined;
}

function describeMismatch(
  existing: PartDraft,
  index: number,
  kind: PartKind,
): StreamFailure | undefined {
  if (existing.kind !== kind) {
    const kindMismatch = { reason: `a ${kind} delta arrives on a ${existing.kind} part`, index };

    return kindMismatch;
  }

  if (existing.isClosed) {
    const afterEnd = { reason: `a ${kind} delta arrives after part_end`, index };

    return afterEnd;
  }

  return undefined;
}

function finishResponse(
  parts: Map<number, PartDraft>,
  protocol: UpstreamProtocol,
  message: { id: string; model: string; closing: MessageEnd },
): StreamResult<ConversationResponse> {
  const orderedIndexes = [...parts.keys()].sort((left, right) => left - right);
  const content: AssistantPart[] = [];

  for (const index of orderedIndexes) {
    const partResult = finishPart(parts.get(index) as PartDraft, index, protocol);

    if (!partResult.isOk) {
      return partResult;
    }

    content.push(partResult.value);
  }

  const response: StreamResult<ConversationResponse> = {
    isOk: true,
    value: {
      id: message.id,
      model: message.model,
      content,
      stopReason: message.closing.stopReason,
      usage: message.closing.usage,
    },
  };

  return response;
}

function finishPart(
  draft: PartDraft,
  index: number,
  protocol: UpstreamProtocol,
): StreamResult<AssistantPart> {
  if (draft.kind === "tool_call") {
    const toolCall = finishToolCall(draft, index);

    return toolCall;
  }

  if (draft.kind === "redacted_reasoning") {
    const part: AssistantPart = { type: "redacted_reasoning", data: draft.data, origin: protocol };
    const finished: StreamResult<AssistantPart> = { isOk: true, value: part };

    return finished;
  }

  const part: AssistantPart =
    draft.kind === "text"
      ? { type: "text", text: draft.text }
      : { type: "reasoning", text: draft.text, signature: draft.signature, origin: protocol };
  const finished: StreamResult<AssistantPart> = { isOk: true, value: part };

  return finished;
}

function finishToolCall(
  draft: Extract<PartDraft, { kind: "tool_call" }>,
  index: number,
): StreamResult<AssistantPart> {
  const inputResult = parseToolInput(draft.inputJson, index);

  if (!inputResult.isOk) {
    return inputResult;
  }

  const toolCall: StreamResult<AssistantPart> = {
    isOk: true,
    value: { type: "tool_call", id: draft.id, name: draft.name, input: inputResult.value },
  };

  return toolCall;
}

function parseToolInput(inputJson: string, index: number): StreamResult<Record<string, unknown>> {
  const isEmpty = inputJson.trim() === "";

  if (isEmpty) {
    const emptyInput: StreamResult<Record<string, unknown>> = { isOk: true, value: {} };

    return emptyInput;
  }

  const parsed = parseJson(inputJson);
  const isObject = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);

  if (!isObject) {
    return failStream("the tool call input is not a JSON object", index);
  }

  const input: StreamResult<Record<string, unknown>> = {
    isOk: true,
    value: parsed as Record<string, unknown>,
  };

  return input;
}

function parseJson(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);

    return parsed;
  } catch {
    return undefined;
  }
}

function failStream<Value>(reason: string, index?: number): StreamResult<Value> {
  const error: StreamFailure = index === undefined ? { reason } : { reason, index };
  const failed: StreamResult<Value> = { isOk: false, error };

  return failed;
}

export type { StreamFailure, StreamResult };
export { collectStream };
