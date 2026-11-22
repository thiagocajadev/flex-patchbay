import type {
  AssistantPart,
  ConversationResponse,
  StreamEvent,
  UpstreamProtocol,
} from "./conversation.contract.ts";
import { sse } from "./inbound.contract.ts";
import {
  readWireToolName,
  type ToolNames,
  writeReasoningCarrier,
} from "./inbound.responses.input.ts";
import type { ParsedResponses } from "./inbound.responses.ts";

type ResponsesStream = { push: (event: StreamEvent) => string; fail: (detail: string) => string };
type ToolCallDraft = { id: string; name: string; arguments: string };
type ReasoningDraft = { text: string; signature?: string };

const CREATED_AT = 0;

function formatResponses(
  response: ConversationResponse,
  parsed: ParsedResponses,
): Record<string, unknown> {
  const output = response.content.flatMap((part, index) =>
    formatOutputPart(part, index, response.id, parsed.toolNames),
  );
  const formatted = {
    id: response.id,
    object: "response",
    created_at: CREATED_AT,
    status: "completed",
    model: parsed.displayModel,
    output,
    usage: {
      input_tokens: response.usage.inputTokens,
      output_tokens: response.usage.outputTokens,
      total_tokens: response.usage.inputTokens + response.usage.outputTokens,
    },
  };

  return formatted;
}

function formatOutputPart(
  part: AssistantPart,
  index: number,
  responseId: string,
  names: ToolNames,
): Record<string, unknown>[] {
  if (part.type === "tool_call") {
    const tool = functionCallItem(
      `fc_${responseId}_${index}`,
      { id: part.id, name: part.name, arguments: JSON.stringify(part.input) },
      names,
      "completed",
    );
    const wrapped = [tool];

    return wrapped;
  }

  if (part.type === "text") {
    const message = messageItem(`msg_${responseId}_${index}`, part.text);
    const wrapped = [message];

    return wrapped;
  }

  const reasoning = reasoningItem(
    `rs_${responseId}_${index}`,
    part.type === "reasoning" ? part.text : "",
    writeReasoningCarrier(part),
  );
  const isEmpty = part.type === "redacted_reasoning" && reasoning.encrypted_content === undefined;
  const wrapped = isEmpty ? [] : [reasoning];

  return wrapped;
}

function createResponsesStream(parsed: ParsedResponses): ResponsesStream {
  let responseId = "";
  let sourceProtocol: UpstreamProtocol | undefined;
  const positions = new Map<number, number>();
  const toolCalls = new Map<number, ToolCallDraft>();
  const text = new Map<number, string>();
  const reasoning = new Map<number, ReasoningDraft>();
  const output = new Map<number, Record<string, unknown>>();
  const stream: ResponsesStream = {
    push: (event) => encodeEvent(event),
    fail: (detail) =>
      sse("error", { type: "error", error: { message: detail, type: "upstream_error" } }),
  };

  function encodeEvent(event: StreamEvent): string {
    if (event.type === "message_start") {
      responseId = event.id;
      sourceProtocol = event.protocol;
      const response = {
        id: responseId,
        object: "response",
        created_at: CREATED_AT,
        status: "in_progress",
        model: parsed.displayModel,
        output: [],
      };
      const encoded = sse("response.created", { type: "response.created", response });

      return encoded;
    }

    if (event.type === "tool_call_start") {
      const draft = { id: event.id, name: event.name, arguments: "" };

      toolCalls.set(event.index, draft);
      const item = functionCallItem(
        toolItemId(event.index),
        draft,
        parsed.toolNames,
        "in_progress",
      );
      const opened = itemAdded(event.index, item);

      return opened;
    }

    if (event.type === "tool_call_delta") {
      const tool = toolCalls.get(event.index);

      if (tool !== undefined) {
        tool.arguments = `${tool.arguments}${event.inputJson}`;
      }

      return "";
    }

    if (event.type === "text_delta") {
      const opening = text.has(event.index)
        ? ""
        : itemAdded(event.index, {
            id: `msg_${responseId}_${event.index}`,
            type: "message",
            role: "assistant",
            status: "in_progress",
            content: [],
          });

      text.set(event.index, `${text.get(event.index) ?? ""}${event.text}`);
      const delta = sse("response.output_text.delta", {
        type: "response.output_text.delta",
        output_index: position(event.index),
        content_index: 0,
        delta: event.text,
      });
      const encoded = `${opening}${delta}`;

      return encoded;
    }

    if (event.type === "reasoning_delta") {
      const draft = reasoning.get(event.index);
      const opening =
        draft === undefined
          ? itemAdded(event.index, {
              type: "reasoning",
              id: reasoningItemId(event.index),
              summary: [],
            })
          : "";

      reasoning.set(event.index, {
        text: `${draft?.text ?? ""}${event.text}`,
        signature: event.signature ?? draft?.signature,
      });
      const delta =
        event.text === ""
          ? ""
          : sse("response.reasoning_summary_text.delta", {
              type: "response.reasoning_summary_text.delta",
              output_index: position(event.index),
              summary_index: 0,
              delta: event.text,
            });
      const encoded = `${opening}${delta}`;

      return encoded;
    }

    if (event.type === "redacted_reasoning") {
      const carrier = writeReasoningCarrier({
        type: "redacted_reasoning",
        data: event.data,
        origin: sourceProtocol ?? "openai-chat",
      });

      if (carrier === undefined) {
        return "";
      }

      const item = reasoningItem(reasoningItemId(event.index), "", carrier);
      const encoded = `${itemAdded(event.index, item)}${itemDone(event.index, item)}`;

      return encoded;
    }

    if (event.type === "part_end") {
      const item = completeItem(event.index);
      const encoded = item === undefined ? "" : itemDone(event.index, item);

      return encoded;
    }

    if (event.type === "message_end") {
      const completedOutput = [...output.entries()]
        .sort(([left], [right]) => position(left) - position(right))
        .map(([, item]) => item);
      const response = {
        id: responseId,
        object: "response",
        created_at: CREATED_AT,
        status: "completed",
        model: parsed.displayModel,
        output: completedOutput,
        usage: {
          input_tokens: event.usage.inputTokens,
          output_tokens: event.usage.outputTokens,
          total_tokens: event.usage.inputTokens + event.usage.outputTokens,
        },
      };
      // why: codex-rs ends the turn with a ResponseIncomplete error on response.incomplete unless its reason is "interrupted", so an answer cut by max_tokens stays completed (codex-api/src/sse/responses.rs, Epic 6)
      const encoded = sse("response.completed", { type: "response.completed", response });

      return encoded;
    }

    return "";
  }

  function completeItem(index: number): Record<string, unknown> | undefined {
    const tool = toolCalls.get(index);
    const prose = text.get(index);
    const thought = reasoning.get(index);
    const item =
      tool !== undefined
        ? functionCallItem(toolItemId(index), tool, parsed.toolNames, "completed")
        : prose !== undefined
          ? messageItem(`msg_${responseId}_${index}`, prose)
          : thought !== undefined
            ? reasoningItem(
                reasoningItemId(index),
                thought.text,
                writeReasoningCarrier({
                  type: "reasoning",
                  text: thought.text,
                  signature: thought.signature,
                  origin: sourceProtocol ?? "openai-chat",
                }),
              )
            : undefined;

    return item;
  }

  function itemAdded(index: number, item: Record<string, unknown>): string {
    const added = sse("response.output_item.added", {
      type: "response.output_item.added",
      output_index: position(index),
      item,
    });

    return added;
  }

  function itemDone(index: number, item: Record<string, unknown>): string {
    output.set(index, item);
    const done = sse("response.output_item.done", {
      type: "response.output_item.done",
      output_index: position(index),
      item,
    });

    return done;
  }

  // why: canonical indexes skip parts this protocol drops, while output_index must count items
  function position(index: number): number {
    if (!positions.has(index)) {
      positions.set(index, positions.size);
    }

    const assigned = positions.get(index) ?? 0;

    return assigned;
  }

  function toolItemId(index: number): string {
    const id = `fc_${responseId}_${index}`;

    return id;
  }

  function reasoningItemId(index: number): string {
    const id = `rs_${responseId}_${index}`;

    return id;
  }

  return stream;
}

function functionCallItem(
  id: string,
  draft: ToolCallDraft,
  names: ToolNames,
  status: "in_progress" | "completed",
): Record<string, unknown> {
  const wire = readWireToolName(names, draft.name);
  const item = {
    type: "function_call",
    id,
    call_id: draft.id,
    name: wire.name,
    ...(wire.namespace === undefined ? {} : { namespace: wire.namespace }),
    arguments: status === "completed" && draft.arguments.trim() === "" ? "{}" : draft.arguments,
    status,
  };

  return item;
}

function messageItem(id: string, text: string): Record<string, unknown> {
  const item = {
    type: "message",
    id,
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text, annotations: [] }],
  };

  return item;
}

function reasoningItem(
  id: string,
  text: string,
  carrier: string | undefined,
): Record<string, unknown> & { encrypted_content?: string } {
  const item = {
    type: "reasoning",
    id,
    summary: text === "" ? [] : [{ type: "summary_text", text }],
    ...(carrier === undefined ? {} : { encrypted_content: carrier }),
  };

  return item;
}

export type { ResponsesStream };
export { createResponsesStream, formatResponses };
