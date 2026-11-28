import { describe, expect, it } from "vitest";
import { createChatStream, formatChatCompletion, parseChatCompletion } from "./inbound.chat.ts";

describe("Chat Completions adapter", () => {
  it("parses Hermes messages, tools and token controls", () => {
    const body = {
      model: "chat-model",
      stream: true,
      reasoning_effort: "medium",
      max_completion_tokens: 100,
      messages: [
        { role: "system", content: "Be brief" },
        { role: "user", content: "Hello" },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "call-1", type: "function", function: { name: "lookup", arguments: "{}" } },
          ],
        },
        { role: "tool", tool_call_id: "call-1", content: "Result" },
      ],
      tools: [{ type: "function", function: { name: "lookup", parameters: { type: "object" } } }],
    };

    const actual = parseChatCompletion(body);

    expect(actual).toMatchObject({
      isOk: true,
      value: {
        request: {
          system: "Be brief",
          maxOutputTokens: 100,
          reasoning: { effort: "medium" },
          messages: [
            { role: "user" },
            { role: "assistant", content: [{ type: "tool_call" }] },
            { role: "user", content: [{ type: "tool_result" }] },
          ],
        },
      },
    });
  });

  it("ends a stream with usage and DONE", () => {
    const stream = createChatStream("chat-model");

    const actual = [
      stream.push({
        type: "message_start",
        id: "response-1",
        model: "upstream",
        protocol: "openai-chat",
      }),
      stream.push({ type: "text_delta", index: 0, text: "Hello" }),
      stream.push({
        type: "message_end",
        stopReason: "end_turn",
        usage: { inputTokens: 2, outputTokens: 1 },
      }),
    ].join("");

    expect(actual).toContain('"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}');
    expect(actual).toContain("data: [DONE]");
  });

  it("ends a stream that fails after content with the error, a usage chunk and DONE", () => {
    const stream = createChatStream("chat-model");
    stream.push({
      type: "message_start",
      id: "response-1",
      model: "upstream",
      protocol: "openai-chat",
    });
    stream.push({ type: "text_delta", index: 0, text: "Hello" });

    const actual = stream.fail("Z.ai: the connection dropped");
    const actualOrder = ["upstream_error", '"usage":', "data: [DONE]"].map((marker) =>
      actual.indexOf(marker),
    );

    expect(actualOrder.every((position) => position >= 0)).toBe(true);
    expect(actualOrder).toEqual([...actualOrder].sort((left, right) => left - right));
    expect(actual).toContain('"id":"response-1"');
    expect(actual.endsWith("data: [DONE]\n\n")).toBe(true);
  });

  it("numbers tool calls from zero even after a text part", () => {
    const stream = createChatStream("chat-model");
    stream.push({
      type: "message_start",
      id: "response-1",
      model: "upstream",
      protocol: "openai-chat",
    });
    stream.push({ type: "text_delta", index: 0, text: "Searching" });

    const actual = stream.push({ type: "tool_call_start", index: 1, id: "call-1", name: "lookup" });

    expect(actual).toContain('"tool_calls":[{"index":0');
  });

  it("formats non-streamed tool calls", () => {
    const actual = formatChatCompletion(
      {
        id: "response-1",
        model: "upstream",
        content: [{ type: "tool_call", id: "call-1", name: "lookup", input: { query: "now" } }],
        stopReason: "tool_use",
        usage: { inputTokens: 2, outputTokens: 1 },
      },
      "chat-model",
    );

    expect(actual).toMatchObject({
      choices: [
        {
          finish_reason: "tool_calls",
          message: { tool_calls: [{ function: { name: "lookup" } }] },
        },
      ],
    });
  });

  it("accepts the valid shapes Hermes and compatible harnesses send", () => {
    const actual = parseChatCompletion({
      model: "chat-model",
      reasoning_effort: "none",
      messages: [
        { role: "system", content: [{ type: "text", text: "Be concise" }] },
        {
          role: "user",
          content: [{ type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0" } }],
        },
        {
          role: "assistant",
          reasoning_content: "plan",
          tool_calls: [{ id: "call-1", function: { name: "lookup", arguments: "" } }],
        },
        { role: "tool", tool_call_id: "call-1", content: [{ type: "text", text: "found" }] },
      ],
    });
    const actualReasoning = actual.isOk ? actual.value.request.reasoning : "failed";

    expect(actualReasoning).toBeUndefined();
    expect(actual).toMatchObject({
      isOk: true,
      value: {
        request: {
          system: "Be concise",
          messages: [
            {
              content: [
                {
                  type: "image",
                  source: { kind: "base64", mediaType: "image/png", data: "iVBORw0" },
                },
              ],
            },
            {
              content: [
                { type: "reasoning", text: "plan" },
                { type: "tool_call", id: "call-1", input: {} },
              ],
            },
            { content: [{ type: "tool_result", content: [{ type: "text", text: "found" }] }] },
          ],
        },
      },
    });
  });

  it("returns reasoning_content in a non-streamed answer", () => {
    const actual = formatChatCompletion(
      {
        id: "chat-1",
        model: "upstream",
        content: [
          { type: "reasoning", text: "plan", origin: "openai-chat" },
          { type: "text", text: "Hello" },
        ],
        stopReason: "end_turn",
        usage: { inputTokens: 2, outputTokens: 1 },
      },
      "chat-model",
    );

    expect(actual).toMatchObject({
      choices: [{ message: { content: "Hello", reasoning_content: "plan" } }],
    });
  });

  it("rejects malformed tool arguments before forwarding", () => {
    const actual = parseChatCompletion({
      model: "chat-model",
      messages: [
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "call-1", function: { name: "lookup", arguments: "{" } }],
        },
      ],
    });

    expect(actual).toMatchObject({ isOk: false, error: { code: "INVALID_INPUT" } });
  });

  it("rejects negative token limits and malformed stop sequences", () => {
    const invalidTokens = parseChatCompletion({
      model: "chat-model",
      messages: [],
      max_tokens: -1,
    });
    const invalidStop = parseChatCompletion({
      model: "chat-model",
      messages: [],
      stop: ["good", 7],
    });

    expect(invalidTokens).toMatchObject({ isOk: false, error: { code: "INVALID_INPUT" } });
    expect(invalidStop).toMatchObject({ isOk: false, error: { code: "INVALID_INPUT" } });
  });
});
