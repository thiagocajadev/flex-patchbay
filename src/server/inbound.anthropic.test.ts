import { describe, expect, it } from "vitest";
import {
  createAnthropicStream,
  formatAnthropicResponse,
  parseAnthropicMessages,
} from "./inbound.anthropic.ts";
import { countAnthropicTokens, formatTokenCount } from "./inbound.tokens.ts";
import type { ResolvedEntry } from "./route.resolve.ts";

const GROQ_ENTRY: ResolvedEntry = {
  provider: "groq",
  model: "openai/gpt-oss-120b",
  protocol: "openai-chat",
  baseUrl: "https://example.com/v1",
  apiKey: "secret",
  tier: "free",
};
const ANTHROPIC_ENTRY: ResolvedEntry = {
  provider: "anthropic",
  model: "claude-sonnet-5-5",
  protocol: "anthropic-messages",
  baseUrl: "https://api.example",
  apiKey: "secret",
  tier: "paid",
};

describe("Anthropic Messages adapter", () => {
  it("parses tool use, tool results, images and signed thinking", () => {
    const body = {
      model: "claude-sonnet-5-5",
      max_tokens: 200,
      stream: true,
      system: [{ type: "text", text: "Be concise" }],
      messages: [
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "plan", signature: "signed" },
            { type: "tool_use", id: "call-1", name: "lookup", input: { key: "a" } },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "call-1",
              content: [{ type: "text", text: "found" }],
            },
            { type: "image", source: { type: "url", url: "https://example.com/image.png" } },
          ],
        },
      ],
    };

    const actual = parseAnthropicMessages(body);
    const expectedMessageCount = 2;
    const actualMessageCount = actual.isOk ? actual.value.request.messages.length : 0;

    expect(actual.isOk).toBe(true);
    expect(actualMessageCount).toBe(expectedMessageCount);
    expect(actual).toMatchObject({
      value: {
        request: {
          system: "Be concise",
          messages: [
            { content: [{ type: "reasoning", signature: "signed" }, { type: "tool_call" }] },
            { content: [{ type: "tool_result" }, { type: "image" }] },
          ],
        },
      },
    });
  });

  it("emits the required closing events and a pre-response ping", () => {
    const stream = createAnthropicStream("claude-sonnet-5-5");

    const actual = [
      stream.ping(),
      stream.push({
        type: "message_start",
        id: "message-1",
        model: "upstream",
        protocol: "openai-chat",
      }),
      stream.push({ type: "text_delta", index: 0, text: "Hello" }),
      stream.push({ type: "part_end", index: 0 }),
      stream.push({
        type: "message_end",
        stopReason: "end_turn",
        usage: { inputTokens: 2, outputTokens: 1 },
      }),
    ].join("");

    expect(actual).toContain("event: ping");
    expect(actual).toContain("event: message_delta");
    expect(actual).toContain("event: message_stop");
  });

  it("carries native input usage in the streamed message start", () => {
    const stream = createAnthropicStream("claude-sonnet-5-5");

    const actual = stream.push({
      type: "message_start",
      id: "message-1",
      model: "upstream",
      protocol: "anthropic-messages",
      usage: { inputTokens: 12, outputTokens: 0, cacheReadTokens: 4 },
    });

    expect(actual).toContain('"input_tokens":12');
    expect(actual).toContain('"cache_read_input_tokens":4');
  });

  it("formats a non-streamed answer in the native message shape", () => {
    const actual = formatAnthropicResponse(
      {
        id: "message-1",
        model: "upstream",
        content: [{ type: "text", text: "Hello" }],
        stopReason: "end_turn",
        usage: { inputTokens: 2, outputTokens: 1 },
      },
      "claude-sonnet-5-5",
    );
    const expectedModel = "claude-sonnet-5-5";
    const actualModel = actual.model;

    expect(actualModel).toBe(expectedModel);
    expect(actual).toMatchObject({ type: "message", usage: { input_tokens: 2, output_tokens: 1 } });
  });

  it("does not send unsigned foreign reasoning back as Anthropic thinking", () => {
    const actual = formatAnthropicResponse(
      {
        id: "message-1",
        model: "upstream",
        content: [
          { type: "reasoning", text: "opaque", origin: "openai-chat" },
          { type: "text", text: "Hello" },
        ],
        stopReason: "end_turn",
        usage: { inputTokens: 2, outputTokens: 1 },
      },
      "claude-sonnet-5-5",
    );
    const actualContent = actual.content;
    const expectedContent = [{ type: "text", text: "Hello" }];

    expect(actualContent).toEqual(expectedContent);
  });

  it("rejects an invalid output-token limit at the boundary", () => {
    const actual = parseAnthropicMessages({
      model: "claude-sonnet-5-5",
      max_tokens: -1,
      messages: [],
    });

    expect(actual).toMatchObject({ isOk: false, error: { code: "INVALID_INPUT" } });
  });

  // why: regression for Claude Code 2.1.283, captured on 2026-11-26; its second request carried [user, system] and got a 400
  it("keeps a system message Claude Code sends inside messages, in place", () => {
    const body = {
      model: "nemotron",
      max_tokens: 32_000,
      stream: true,
      system: [{ type: "text", text: "You are Claude Code." }],
      messages: [
        { role: "user", content: [{ type: "text", text: "Responda apenas: ok" }] },
        {
          role: "system",
          content: [
            {
              type: "text",
              text: "Reminder: keep answers short.",
              cache_control: { type: "ephemeral" },
            },
          ],
        },
      ],
    };

    const actual = parseAnthropicMessages(body);
    const actualRequest = actual.isOk ? actual.value.request : undefined;

    const expectedMessages = [
      { role: "user", content: [{ type: "text", text: "Responda apenas: ok" }] },
      { role: "system", content: [{ type: "text", text: "Reminder: keep answers short." }] },
    ];
    const expectedSystem = "You are Claude Code.";

    expect(actual.isOk).toBe(true);
    expect(actualRequest?.messages).toEqual(expectedMessages);
    expect(actualRequest?.system).toBe(expectedSystem);
  });

  it("refuses a system message that carries anything but text, and an unknown role", () => {
    const withImage = parseAnthropicMessages({
      model: "nemotron",
      messages: [
        {
          role: "system",
          content: [{ type: "image", source: { type: "url", url: "https://example.com/a.png" } }],
        },
      ],
    });
    const withNumber = parseAnthropicMessages({
      model: "nemotron",
      messages: [{ role: "system", content: 42 }],
    });
    const withTool = parseAnthropicMessages({
      model: "nemotron",
      messages: [{ role: "tool", content: "x" }],
    });

    const expectedImage = {
      isOk: false,
      error: { code: "INVALID_INPUT", detail: expect.stringContaining("messages[0].content[0]") },
    };
    const expectedNumber = { isOk: false, error: { code: "INVALID_INPUT" } };
    const expectedTool = {
      isOk: false,
      error: { detail: expect.stringContaining("must be user, assistant or system") },
    };

    expect(withImage).toMatchObject(expectedImage);
    expect(withNumber).toMatchObject(expectedNumber);
    expect(withTool).toMatchObject(expectedTool);
  });

  it("estimates tokens for a non-Anthropic route", async () => {
    const parsed = parseAnthropicMessages({
      model: "claude-sonnet-5-5",
      messages: [{ role: "user", content: "Hello world" }],
    });

    if (!parsed.isOk) {
      throw new Error("valid fixture must parse");
    }

    const actual = await countAnthropicTokens({
      conversation: parsed.value,
      entry: {
        provider: "groq",
        model: "openai/gpt-oss-120b",
        protocol: "openai-chat",
        baseUrl: "https://example.com/v1",
        apiKey: "secret",
        tier: "free",
      },
      transport: { fetch },
      signal: new AbortController().signal,
    });

    const actualTokens = formatTokenCount(actual).input_tokens;

    expect(actual).toMatchObject({ isEstimate: true });
    expect(actualTokens).toBeGreaterThan(0);
  });

  it("counts an image at a fixed cost instead of its base64 length", async () => {
    const parsed = parseAnthropicMessages({
      model: "claude-sonnet-5-5",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: "image/png", data: "A".repeat(400_000) },
            },
          ],
        },
      ],
    });

    if (!parsed.isOk) {
      throw new Error("valid fixture must parse");
    }

    const actual = await countAnthropicTokens({
      conversation: parsed.value,
      entry: { ...GROQ_ENTRY },
      transport: { fetch },
      signal: new AbortController().signal,
    });
    const expectedCeiling = 2_000;

    expect(actual.inputTokens).toBeLessThan(expectedCeiling);
  });

  it("falls back to the estimate when the native count fails", async () => {
    const parsed = parseAnthropicMessages({
      model: "claude-sonnet-5-5",
      messages: [{ role: "user", content: "Hello world" }],
    });

    if (!parsed.isOk) {
      throw new Error("valid fixture must parse");
    }

    const transport = {
      fetch: async () => {
        const response = new Response("{}", { status: 500 });

        return response;
      },
    };
    const actual = await countAnthropicTokens({
      conversation: parsed.value,
      entry: { ...ANTHROPIC_ENTRY },
      transport,
      signal: new AbortController().signal,
    });

    expect(actual).toMatchObject({ isEstimate: true });
  });

  it("uses Anthropic's native count when the route targets Anthropic", async () => {
    const parsed = parseAnthropicMessages({
      model: "claude-sonnet-5-5",
      messages: [{ role: "user", content: "Hello world" }],
    });

    if (!parsed.isOk) {
      throw new Error("valid fixture must parse");
    }

    let requestedPath = "";
    let requestedBody = "";
    const transport = {
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        requestedPath = String(input);
        requestedBody = String(init?.body);
        const response = new Response(JSON.stringify({ input_tokens: 17 }), { status: 200 });

        return response;
      },
    };
    const actual = await countAnthropicTokens({
      conversation: parsed.value,
      entry: {
        provider: "anthropic",
        model: "claude-sonnet-5-5",
        protocol: "anthropic-messages",
        baseUrl: "https://api.example",
        apiKey: "secret",
        tier: "paid",
      },
      transport,
      signal: new AbortController().signal,
    });
    const expectedPath = "https://api.example/v1/messages/count_tokens";

    const expectedCount = { inputTokens: 17, isEstimate: false };

    expect(requestedPath).toBe(expectedPath);
    expect(actual).toEqual(expectedCount);
    expect(requestedBody).not.toContain("max_tokens");
    expect(requestedBody).not.toContain('"stream"');
  });

  it("numbers Anthropic blocks from zero when foreign reasoning is dropped", () => {
    const stream = createAnthropicStream("claude-sonnet-5-5");

    const actual = [
      stream.push({ type: "message_start", id: "m-1", model: "gpt-oss", protocol: "openai-chat" }),
      stream.push({ type: "reasoning_delta", index: 0, text: "thinking" }),
      stream.push({ type: "part_end", index: 0 }),
      stream.push({ type: "text_delta", index: 1, text: "Hello" }),
      stream.push({ type: "part_end", index: 1 }),
    ].join("");

    expect(actual).toContain('"type":"content_block_start","index":0');
    expect(actual).not.toContain('"index":1');
  });

  it("repeats input usage in message_delta when message_start had none", () => {
    const stream = createAnthropicStream("claude-sonnet-5-5");

    stream.push({ type: "message_start", id: "m-1", model: "upstream", protocol: "openai-chat" });
    const actual = stream.push({
      type: "message_end",
      stopReason: "end_turn",
      usage: { inputTokens: 42, outputTokens: 3 },
    });

    expect(actual).toContain('"usage":{"input_tokens":42,"output_tokens":3}');
  });

  it("honours thinking disabled over an effort and enables adaptive thinking alone", () => {
    const disabled = parseAnthropicMessages({
      model: "claude-sonnet-5-5",
      messages: [],
      thinking: { type: "disabled" },
      output_config: { effort: "high" },
    });
    const adaptive = parseAnthropicMessages({
      model: "claude-sonnet-5-5",
      messages: [],
      thinking: { type: "adaptive" },
    });
    const actualDisabled = disabled.isOk ? disabled.value.request.reasoning : "failed";
    const actualAdaptive = adaptive.isOk ? adaptive.value.request.reasoning : "failed";
    const expectedAdaptive = {};

    expect(actualDisabled).toBeUndefined();
    expect(actualAdaptive).toEqual(expectedAdaptive);
  });

  it("rejects an Anthropic server tool as unsupported and names its type", () => {
    const actual = parseAnthropicMessages({
      model: "claude-sonnet-5-5",
      messages: [],
      tools: [{ type: "web_search_20250305", name: "web_search" }],
    });

    expect(actual).toMatchObject({
      isOk: false,
      error: {
        code: "UNSUPPORTED_FEATURE",
        detail: expect.stringContaining("web_search_20250305"),
      },
    });
  });

  it("accepts a tool_result without content", () => {
    const actual = parseAnthropicMessages({
      model: "claude-sonnet-5-5",
      messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "call-1" }] }],
    });

    expect(actual).toMatchObject({
      isOk: true,
      value: { request: { messages: [{ content: [{ type: "tool_result", content: [] }] }] } },
    });
  });
});
