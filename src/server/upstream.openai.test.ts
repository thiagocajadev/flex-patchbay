import { describe, expect, it } from "vitest";
import type { Message } from "./conversation.contract.ts";
import { collectStream } from "./conversation.stream.ts";
import { PROVIDER_PRESETS, type Provider } from "./provider.registry.ts";
import {
  collectEntries,
  createCall,
  createFakeTransport,
  dataLines,
  eventsOf,
  jsonResponse,
  sentBody,
  sentHeaders,
  streamResponse,
  TEST_KEY,
} from "./upstream.fixtures.ts";
import { buildChatBody } from "./upstream.openai.body.ts";
import { sendOpenAiChat } from "./upstream.openai.ts";

function presetOf(id: string): Provider {
  const preset = PROVIDER_PRESETS.find((candidate) => candidate.id === id) as Provider;

  return preset;
}

const ZAI = presetOf("zai");
const OPENROUTER = presetOf("openrouter");
const MISTRAL = presetOf("mistral");
const NVIDIA = presetOf("nvidia-nim");

function chunk(delta: Record<string, unknown>, finishReason: string | null = null): object {
  const payload = {
    id: "chatcmpl-1",
    model: "glm-4.7-flash",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };

  return payload;
}

async function sendAndCollect(provider: Provider, ...lines: string[]) {
  const transport = createFakeTransport(() => streamResponse(...lines));
  const result = await sendOpenAiChat(createCall(provider), transport);
  const entries = result.isOk ? await collectEntries(result.events) : [];
  const collected = { result, entries, transport };

  return collected;
}

describe("sendOpenAiChat", () => {
  it("streams reasoning, text and usage into a response the collector accepts", async () => {
    const { entries } = await sendAndCollect(
      ZAI,
      ...dataLines(
        chunk({ role: "assistant", reasoning: "Think" }),
        chunk({ reasoning: "ing." }),
        chunk({ content: "Hello" }),
        chunk({ content: " there" }, "stop"),
        {
          id: "chatcmpl-1",
          choices: [],
          usage: {
            prompt_tokens: 12,
            completion_tokens: 5,
            prompt_tokens_details: { cached_tokens: 4 },
            completion_tokens_details: { reasoning_tokens: 2 },
          },
        },
        "[DONE]",
      ),
    );

    const expected = {
      isOk: true,
      value: {
        id: "chatcmpl-1",
        model: "glm-4.7-flash",
        content: [
          { type: "reasoning", text: "Thinking.", signature: undefined, origin: "openai-chat" },
          { type: "text", text: "Hello there" },
        ],
        stopReason: "end_turn",
        usage: { inputTokens: 12, outputTokens: 5, cacheReadTokens: 4, reasoningTokens: 2 },
      },
    };
    const actual = collectStream(eventsOf(entries));

    expect(actual).toEqual(expected);
  });

  it("keys interleaved parallel tool calls by their index", async () => {
    const { entries } = await sendAndCollect(
      ZAI,
      ...dataLines(
        chunk({ content: "Checking." }),
        chunk({
          tool_calls: [{ index: 0, id: "call_a", function: { name: "read", arguments: "" } }],
        }),
        chunk({
          tool_calls: [{ index: 1, id: "call_b", function: { name: "list", arguments: '{"d' } }],
        }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: '{"path":' } }] }),
        chunk({ tool_calls: [{ index: 1, function: { arguments: 'ir":"/"}' } }] }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: '"a.ts"}' } }] }, "tool_calls"),
        "[DONE]",
      ),
    );

    const expected = [
      { type: "text", text: "Checking." },
      { type: "tool_call", id: "call_a", name: "read", input: { path: "a.ts" } },
      { type: "tool_call", id: "call_b", name: "list", input: { dir: "/" } },
    ];
    const expectedStop = "tool_use";
    const actual = collectStream(eventsOf(entries));
    const actualContent = actual.isOk ? actual.value.content : [];
    const actualStop = actual.isOk ? actual.value.stopReason : undefined;

    expect(actualContent).toEqual(expected);
    expect(actualStop).toBe(expectedStop);
  });

  it("reads Mistral thinking chunks inside an array content", async () => {
    const { entries } = await sendAndCollect(
      MISTRAL,
      ...dataLines(
        chunk({ content: [{ type: "thinking", thinking: [{ type: "text", text: "Plan." }] }] }),
        chunk({
          content: [
            { type: "thinking", thinking: [], closed: true },
            { type: "text", text: "Done" },
          ],
        }),
        chunk({ content: "." }, "stop"),
        "[DONE]",
      ),
    );

    const expected = [
      { type: "reasoning", text: "Plan.", signature: undefined, origin: "openai-chat" },
      { type: "text", text: "Done." },
    ];
    const actual = collectStream(eventsOf(entries));
    const actualContent = actual.isOk ? actual.value.content : [];

    expect(actualContent).toEqual(expected);
  });

  it("skips keep-alive comments and ends once when OpenRouter repeats the finish with usage", async () => {
    const { entries } = await sendAndCollect(
      OPENROUTER,
      ": OPENROUTER PROCESSING\n\n",
      ...dataLines(
        chunk({ content: "Hi" }, "stop"),
        { ...chunk({}, "stop"), usage: { prompt_tokens: 3, completion_tokens: 1 } },
        "[DONE]",
      ),
    );

    const expectedEnds = 1;
    const expectedUsage = { inputTokens: 3, outputTokens: 1 };
    const events = eventsOf(entries);
    const actualEnds = events.filter((event) => event.type === "message_end").length;
    const actual = collectStream(events);
    const actualUsage = actual.isOk ? actual.value.usage : undefined;

    expect(actualEnds).toBe(expectedEnds);
    expect(actualUsage).toEqual(expectedUsage);
  });

  it("ends with a failure when an error chunk arrives inside a 200 stream", async () => {
    const { entries } = await sendAndCollect(
      OPENROUTER,
      ...dataLines(chunk({ content: "Par" }), {
        error: { code: 502, message: "Provider returned error" },
        choices: [{ index: 0, delta: {}, finish_reason: "error" }],
      }),
    );

    const expected = { kind: "http", status: 502 };
    const lastEntry = entries.at(-1);
    const actual = lastEntry?.isOk === false ? lastEntry.failure : undefined;

    expect(actual).toEqual(expected);
  });

  it("ends with a truncation failure when the body closes before a finish reason", async () => {
    const { entries } = await sendAndCollect(ZAI, ...dataLines(chunk({ content: "Par" })));

    const expected = { kind: "network", code: "STREAM_TRUNCATED" };
    const lastEntry = entries.at(-1);
    const actual = lastEntry?.isOk === false ? lastEntry.failure : undefined;

    expect(actual).toEqual(expected);
  });

  it("returns a failure without the key when the provider refuses and echoes it", async () => {
    const transport = createFakeTransport(() =>
      jsonResponse(401, {
        error: { message: `Invalid API Key ${TEST_KEY}`, code: "invalid_api_key" },
      }),
    );

    const expected = { kind: "http", status: 401 };
    const actual = await sendOpenAiChat(createCall(ZAI), transport);
    const actualFailure = actual.isOk ? undefined : actual.failure;
    const actualLeak = actual.isOk ? true : actual.detail.includes(TEST_KEY.slice(4, 16));

    expect(actualFailure).toEqual(expected);
    expect(actualLeak).toBe(false);
  });

  it("returns a network failure when the connection fails, and cancelled when aborted", async () => {
    const refused = createFakeTransport(() => {
      throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    });
    const controller = new AbortController();
    const aborted = createFakeTransport(() => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    });

    const expectedRefused = { kind: "network", code: "ECONNREFUSED" };
    const expectedAborted = { kind: "cancelled" };
    const refusedResult = await sendOpenAiChat(createCall(ZAI), refused);
    const abortedResult = await sendOpenAiChat(
      { ...createCall(ZAI), signal: controller.signal },
      aborted,
    );
    const actualRefused = refusedResult.isOk ? undefined : refusedResult.failure;
    const actualAborted = abortedResult.isOk ? undefined : abortedResult.failure;

    expect(actualRefused).toEqual(expectedRefused);
    expect(actualAborted).toEqual(expectedAborted);
  });

  it("sends the key only in the authorization header and maps the conversation", async () => {
    const transport = createFakeTransport(() =>
      streamResponse(...dataLines(chunk({ content: "ok" }, "stop"), "[DONE]")),
    );
    const call = createCall(ZAI, {
      system: "Be brief.",
      maxOutputTokens: 256,
      reasoning: { effort: "low" },
      toolChoice: { name: "read" },
      tools: [{ name: "read", description: "Read a file", inputSchema: { type: "object" } }],
      messages: [
        { role: "user", content: [{ type: "text", text: "Open a.ts" }] },
        {
          role: "assistant",
          content: [
            { type: "reasoning", text: "hidden", origin: "anthropic-messages", signature: "sig" },
            { type: "tool_call", id: "call_a", name: "read", input: { path: "a.ts" } },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              toolCallId: "call_a",
              isError: true,
              content: [
                { type: "text", text: "not found" },
                { type: "image", source: { kind: "base64", mediaType: "image/png", data: "AAA" } },
              ],
            },
            { type: "text", text: "Try again" },
          ],
        },
      ],
    });

    await sendOpenAiChat(call, transport);

    const expectedUrl = "https://api.z.ai/api/paas/v4/chat/completions";
    const expectedAuthorization = `Bearer ${TEST_KEY}`;
    const expectedBody = {
      model: ZAI.models[0],
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 256,
      reasoning_effort: "low",
      tool_choice: { type: "function", function: { name: "read" } },
      tools: [
        {
          type: "function",
          function: { name: "read", description: "Read a file", parameters: { type: "object" } },
        },
      ],
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "Open a.ts" },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call_a",
              type: "function",
              function: { name: "read", arguments: '{"path":"a.ts"}' },
            },
          ],
        },
        { role: "tool", tool_call_id: "call_a", content: "Error: not found" },
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } },
            { type: "text", text: "Try again" },
          ],
        },
      ],
    };
    const actualUrl = transport.requests[0]?.url;
    const actualAuthorization = sentHeaders(transport).authorization;
    const actualBody = sentBody(transport);

    expect(actualUrl).toBe(expectedUrl);
    expect(actualAuthorization).toBe(expectedAuthorization);
    expect(actualBody).toEqual(expectedBody);
  });

  it("sends no Authorization header to a provider without a key", async () => {
    const transport = createFakeTransport(() =>
      streamResponse(...dataLines(chunk({ content: "ok" }, "stop"), "[DONE]")),
    );
    const ollama = presetOf("ollama");

    await sendOpenAiChat(
      { ...createCall(ollama), connection: { baseUrl: ollama.baseUrl, apiKey: "" } },
      transport,
    );

    const actual = "authorization" in sentHeaders(transport);

    expect(actual).toBe(false);
  });

  it("leaves stream_options out for NVIDIA NIM", async () => {
    const transport = createFakeTransport(() =>
      streamResponse(...dataLines(chunk({ content: "ok" }, "stop"), "[DONE]")),
    );

    await sendOpenAiChat(createCall(NVIDIA), transport);

    const actual = "stream_options" in sentBody(transport);

    expect(actual).toBe(false);
  });
});

describe("buildChatBody", () => {
  it("sends a mid-conversation system message as a system chat message in place", () => {
    const capturedTurn: Message[] = [
      { role: "user", content: [{ type: "text", text: "Responda apenas: ok" }] },
      { role: "system", content: [{ type: "text", text: "Reminder: keep answers short." }] },
    ];

    const actual = buildChatBody(
      { model: "nemotron", system: "You are Claude Code.", messages: capturedTurn, stream: true },
      "nvidia-nim",
    );

    const expectedMessages = [
      { role: "system", content: "You are Claude Code." },
      { role: "user", content: "Responda apenas: ok" },
      { role: "system", content: "Reminder: keep answers short." },
    ];

    expect(actual.messages).toEqual(expectedMessages);
  });

  it.each([
    ["xai", false],
    ["zai", true],
  ])("sends stop sequences to %s: %s", (providerId, expectedStop) => {
    const turn: Message[] = [{ role: "user", content: [{ type: "text", text: "Hi" }] }];

    const actual = buildChatBody(
      { model: "m", messages: turn, stream: true, stopSequences: ["END"] },
      providerId,
    );
    const actualStop = "stop" in actual;

    expect(actualStop).toBe(expectedStop);
  });

  it.each([
    ["openai", "max_completion_tokens", "max_tokens"],
    ["azure-openai", "max_completion_tokens", "max_tokens"],
    ["zai", "max_tokens", "max_completion_tokens"],
  ])("names the output limit the way %s expects", (providerId, expectedField, absentField) => {
    const turn: Message[] = [{ role: "user", content: [{ type: "text", text: "Hi" }] }];

    const actual = buildChatBody(
      { model: "gpt-6.2-sol", messages: turn, stream: true, maxOutputTokens: 64 },
      providerId,
    );

    expect(actual[expectedField]).toBe(64);
    expect(absentField in actual).toBe(false);
  });
});
