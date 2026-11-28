import type {
  ConversationResponse,
  StreamEvent,
  UpstreamProtocol,
  Usage,
} from "./conversation.contract.ts";
import { sse } from "./inbound.contract.ts";

type AnthropicStream = {
  push: (event: StreamEvent) => string;
  ping: () => string;
  fail: (detail: string) => string;
};

function formatAnthropicResponse(
  response: ConversationResponse,
  displayModel: string,
): Record<string, unknown> {
  const content = response.content.flatMap<Record<string, unknown>>((part) => {
    if (part.type === "text") {
      const text = [{ type: "text", text: part.text }];

      return text;
    }

    if (part.type === "tool_call") {
      const tool = [{ type: "tool_use", id: part.id, name: part.name, input: part.input }];

      return tool;
    }

    if (part.type === "redacted_reasoning") {
      const replayable =
        part.origin === "anthropic-messages"
          ? [{ type: "redacted_thinking", data: part.data }]
          : [];

      return replayable;
    }

    const reasoning =
      part.origin === "anthropic-messages" && part.signature !== undefined
        ? [{ type: "thinking", thinking: part.text, signature: part.signature }]
        : [];

    return reasoning;
  });
  const formatted = {
    id: response.id,
    type: "message",
    role: "assistant",
    model: displayModel,
    content,
    stop_reason: response.stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: response.usage.inputTokens,
      output_tokens: response.usage.outputTokens,
      ...(response.usage.cacheReadTokens === undefined
        ? {}
        : { cache_read_input_tokens: response.usage.cacheReadTokens }),
      ...(response.usage.cacheWriteTokens === undefined
        ? {}
        : { cache_creation_input_tokens: response.usage.cacheWriteTokens }),
    },
  };

  return formatted;
}

function createAnthropicStream(displayModel: string): AnthropicStream {
  const wireIndexes = new Map<number, number>();
  let sourceProtocol: UpstreamProtocol | undefined;
  let inputUsage: Record<string, number> = { input_tokens: 0 };
  const state: AnthropicStream = {
    push: (event) => encodeEvent(event),
    ping: () => sse("ping", { type: "ping" }),
    fail: (detail) =>
      sse("error", { type: "error", error: { type: "api_error", message: detail } }),
  };

  function encodeEvent(event: StreamEvent): string {
    if (event.type === "message_start") {
      sourceProtocol = event.protocol;
      inputUsage = formatInputUsage(event.usage ?? { inputTokens: 0, outputTokens: 0 });
      const message = {
        id: event.id,
        type: "message",
        role: "assistant",
        content: [],
        model: displayModel,
        stop_reason: null,
        stop_sequence: null,
        usage: { ...inputUsage, output_tokens: event.usage?.outputTokens ?? 0 },
      };
      const encoded = sse("message_start", { type: "message_start", message });

      return encoded;
    }

    if (event.type === "message_end") {
      const finalInput = formatInputUsage(event.usage);
      const usage = {
        ...(event.usage.inputTokens > 0 ? finalInput : inputUsage),
        output_tokens: event.usage.outputTokens,
      };
      const delta = sse("message_delta", {
        type: "message_delta",
        delta: { stop_reason: event.stopReason, stop_sequence: null },
        usage,
      });
      const encoded = `${delta}${sse("message_stop", { type: "message_stop" })}`;

      return encoded;
    }

    if (event.type === "part_end") {
      const wireIndex = wireIndexes.get(event.index);
      const ended =
        wireIndex === undefined
          ? ""
          : sse("content_block_stop", { type: "content_block_stop", index: wireIndex });

      return ended;
    }

    if (
      (event.type === "reasoning_delta" || event.type === "redacted_reasoning") &&
      sourceProtocol !== "anthropic-messages"
    ) {
      return "";
    }

    const kind =
      event.type === "text_delta"
        ? "text"
        : event.type === "reasoning_delta"
          ? "thinking"
          : event.type === "redacted_reasoning"
            ? "redacted_thinking"
            : "tool_use";
    const isOpen = wireIndexes.has(event.index);

    if (!isOpen) {
      wireIndexes.set(event.index, wireIndexes.size);
    }

    const wireIndex = wireIndexes.get(event.index) ?? 0;
    const opening = isOpen ? "" : openBlock(event, kind, wireIndex);
    const delta = encodeDelta(event, wireIndex);
    const encoded = `${opening}${delta}`;

    return encoded;
  }

  function openBlock(
    event: Exclude<StreamEvent, { type: "message_start" | "message_end" | "part_end" }>,
    kind: "text" | "thinking" | "tool_use" | "redacted_thinking",
    wireIndex: number,
  ): string {
    const contentBlock =
      kind === "tool_use" && event.type === "tool_call_start"
        ? { type: kind, id: event.id, name: event.name, input: {} }
        : kind === "redacted_thinking" && event.type === "redacted_reasoning"
          ? { type: kind, data: event.data }
          : kind === "thinking"
            ? { type: kind, thinking: "" }
            : { type: kind, text: "" };
    const opened = sse("content_block_start", {
      type: "content_block_start",
      index: wireIndex,
      content_block: contentBlock,
    });

    return opened;
  }

  function encodeDelta(
    event: Exclude<StreamEvent, { type: "message_start" | "message_end" | "part_end" }>,
    wireIndex: number,
  ): string {
    if (event.type === "text_delta") {
      const encoded = sse("content_block_delta", {
        type: "content_block_delta",
        index: wireIndex,
        delta: { type: "text_delta", text: event.text },
      });

      return encoded;
    }

    if (event.type === "reasoning_delta") {
      const text =
        event.text === ""
          ? ""
          : sse("content_block_delta", {
              type: "content_block_delta",
              index: wireIndex,
              delta: { type: "thinking_delta", thinking: event.text },
            });
      const signature =
        event.signature === undefined
          ? ""
          : sse("content_block_delta", {
              type: "content_block_delta",
              index: wireIndex,
              delta: { type: "signature_delta", signature: event.signature },
            });
      const encoded = `${text}${signature}`;

      return encoded;
    }

    if (event.type === "tool_call_delta") {
      const encoded = sse("content_block_delta", {
        type: "content_block_delta",
        index: wireIndex,
        delta: { type: "input_json_delta", partial_json: event.inputJson },
      });

      return encoded;
    }

    return "";
  }

  return state;
}

function formatInputUsage(usage: Usage): Record<string, number> {
  const formatted = {
    input_tokens: usage.inputTokens,
    ...(usage.cacheReadTokens === undefined
      ? {}
      : { cache_read_input_tokens: usage.cacheReadTokens }),
    ...(usage.cacheWriteTokens === undefined
      ? {}
      : { cache_creation_input_tokens: usage.cacheWriteTokens }),
  };

  return formatted;
}

export type { AnthropicStream };
export { createAnthropicStream, formatAnthropicResponse };
