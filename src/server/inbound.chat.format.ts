import type { ConversationResponse, StreamEvent } from "./conversation.contract.ts";

type ChatStream = { push: (event: StreamEvent) => string; fail: (detail: string) => string };
const DEFAULT_CREATED = 0;

function formatChatCompletion(
  response: ConversationResponse,
  displayModel: string,
): Record<string, unknown> {
  const content = response.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
  const toolCalls = response.content
    .filter((part) => part.type === "tool_call")
    .map((part) => ({
      id: part.id,
      type: "function",
      function: { name: part.name, arguments: JSON.stringify(part.input) },
    }));
  const reasoning = response.content
    .filter((part) => part.type === "reasoning")
    .map((part) => part.text)
    .join("");
  const message = {
    role: "assistant",
    content: content === "" ? null : content,
    ...(reasoning === "" ? {} : { reasoning_content: reasoning }),
    ...(toolCalls.length === 0 ? {} : { tool_calls: toolCalls }),
  };
  const formatted = {
    id: response.id,
    object: "chat.completion",
    created: DEFAULT_CREATED,
    model: displayModel,
    choices: [{ index: 0, message, finish_reason: chatFinishReason(response.stopReason) }],
    usage: {
      prompt_tokens: response.usage.inputTokens,
      completion_tokens: response.usage.outputTokens,
      total_tokens: response.usage.inputTokens + response.usage.outputTokens,
    },
  };

  return formatted;
}

function createChatStream(displayModel: string): ChatStream {
  let id = "";
  const toolIndexes = new Map<number, number>();
  const stream: ChatStream = {
    push: (event) => encodeEvent(event),
    fail: (detail) => encodeFailure(detail),
  };

  // why: Hermes takes the final usage chunk and [DONE] as proof the stream ended; without them a cut answer looks like a dropped connection (Epic 5 review)
  function encodeFailure(detail: string): string {
    const error = `data: ${JSON.stringify({ error: { message: detail, type: "upstream_error" } })}\n\n`;
    const usage = chatChunk(id, displayModel, [], {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
    });
    const ended = `${error}${usage}data: [DONE]\n\n`;

    return ended;
  }

  function encodeEvent(event: StreamEvent): string {
    if (event.type === "message_start") {
      id = event.id;
      const chunk = chatChunk(id, displayModel, [
        { index: 0, delta: { role: "assistant" }, finish_reason: null },
      ]);

      return chunk;
    }

    if (event.type === "message_end") {
      const finish = chatChunk(id, displayModel, [
        { index: 0, delta: {}, finish_reason: chatFinishReason(event.stopReason) },
      ]);
      const usage = chatChunk(id, displayModel, [], {
        prompt_tokens: event.usage.inputTokens,
        completion_tokens: event.usage.outputTokens,
        total_tokens: event.usage.inputTokens + event.usage.outputTokens,
      });
      const encoded = `${finish}${usage}data: [DONE]\n\n`;

      return encoded;
    }

    if (event.type === "text_delta" || event.type === "reasoning_delta") {
      const delta =
        event.type === "text_delta" ? { content: event.text } : { reasoning_content: event.text };
      const chunk = chatChunk(id, displayModel, [{ index: 0, delta, finish_reason: null }]);

      return chunk;
    }

    if (event.type === "tool_call_start" || event.type === "tool_call_delta") {
      if (event.type === "tool_call_start") {
        toolIndexes.set(event.index, toolIndexes.size);
      }

      const toolIndex = toolIndexes.get(event.index);

      if (toolIndex === undefined) {
        const ignored = "";

        return ignored;
      }

      const tool =
        event.type === "tool_call_start"
          ? {
              index: toolIndex,
              id: event.id,
              type: "function",
              function: { name: event.name, arguments: "" },
            }
          : { index: toolIndex, function: { arguments: event.inputJson } };
      const chunk = chatChunk(id, displayModel, [
        { index: 0, delta: { tool_calls: [tool] }, finish_reason: null },
      ]);

      return chunk;
    }

    return "";
  }

  return stream;
}

function chatFinishReason(reason: string): string {
  const finish =
    reason === "max_tokens"
      ? "length"
      : reason === "tool_use"
        ? "tool_calls"
        : reason === "refusal"
          ? "content_filter"
          : "stop";

  return finish;
}

function chatChunk(id: string, model: string, choices: unknown[], usage?: unknown): string {
  const payload = {
    id,
    object: "chat.completion.chunk",
    created: DEFAULT_CREATED,
    model,
    choices,
    ...(usage === undefined ? {} : { usage }),
  };
  const encoded = `data: ${JSON.stringify(payload)}\n\n`;

  return encoded;
}

export type { ChatStream };
export { createChatStream, formatChatCompletion };
