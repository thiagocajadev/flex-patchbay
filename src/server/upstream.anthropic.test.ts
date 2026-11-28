import { describe, expect, it } from "vitest";
import { collectStream } from "./conversation.stream.ts";
import { PROVIDER_PRESETS, type Provider } from "./provider.registry.ts";
import { ANTHROPIC_VERSION, sendAnthropicMessages } from "./upstream.anthropic.ts";
import {
  collectEntries,
  createCall,
  createFakeTransport,
  eventsOf,
  jsonResponse,
  namedEvents,
  sentBody,
  sentHeaders,
  streamResponse,
  TEST_KEY,
} from "./upstream.fixtures.ts";

const ANTHROPIC = PROVIDER_PRESETS.find((preset) => preset.id === "anthropic") as Provider;

const MESSAGE_START = {
  type: "message_start",
  message: {
    id: "msg_1",
    type: "message",
    role: "assistant",
    content: [],
    model: "claude-sonnet-5-5",
    usage: {
      input_tokens: 20,
      output_tokens: 1,
      cache_read_input_tokens: 8,
      cache_creation_input_tokens: 0,
    },
  },
};

const MESSAGE_STOP = { type: "message_stop" };

function messageDelta(stopReason: string, outputTokens: number) {
  const delta = {
    type: "message_delta",
    delta: { stop_reason: stopReason, stop_sequence: null },
    usage: { output_tokens: outputTokens },
  };

  return delta;
}

async function sendAndCollect(...lines: string[]) {
  const transport = createFakeTransport(() => streamResponse(...lines));
  const result = await sendAnthropicMessages(createCall(ANTHROPIC), transport);
  const entries = result.isOk ? await collectEntries(result.events) : [];
  const collected = { result, entries, transport };

  return collected;
}

describe("sendAnthropicMessages", () => {
  it("streams signed thinking, text and usage into a response the collector accepts", async () => {
    const { entries } = await sendAndCollect(
      ...namedEvents(
        MESSAGE_START,
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "thinking", thinking: "", signature: "" },
        },
        { type: "ping" },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "thinking_delta", thinking: "Plan." },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "signature_delta", signature: "sig==" },
        },
        { type: "content_block_stop", index: 0 },
        { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Hello" } },
        { type: "content_block_stop", index: 1 },
        messageDelta("end_turn", 15),
        MESSAGE_STOP,
      ),
    );

    const expected = {
      isOk: true,
      value: {
        id: "msg_1",
        model: "claude-sonnet-5-5",
        content: [
          { type: "reasoning", text: "Plan.", signature: "sig==", origin: "anthropic-messages" },
          { type: "text", text: "Hello" },
        ],
        stopReason: "end_turn",
        usage: { inputTokens: 20, outputTokens: 15, cacheReadTokens: 8, cacheWriteTokens: 0 },
      },
    };
    const actual = collectStream(eventsOf(entries));

    expect(actual).toEqual(expected);
  });

  it("assembles a tool call and preserves redacted thinking for replay", async () => {
    const { entries } = await sendAndCollect(
      ...namedEvents(
        MESSAGE_START,
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "redacted_thinking", data: "x" },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "content_block_start",
          index: 1,
          content_block: { type: "tool_use", id: "toolu_1", name: "read", input: {} },
        },
        {
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json: '{"pa' },
        },
        {
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json: 'th":"a.ts"}' },
        },
        { type: "content_block_stop", index: 1 },
        messageDelta("tool_use", 9),
        MESSAGE_STOP,
      ),
    );

    const expected = [
      { type: "redacted_reasoning", data: "x", origin: "anthropic-messages" },
      { type: "tool_call", id: "toolu_1", name: "read", input: { path: "a.ts" } },
    ];
    const expectedStop = "tool_use";
    const actual = collectStream(eventsOf(entries));
    const actualContent = actual.isOk ? actual.value.content : [];
    const actualStop = actual.isOk ? actual.value.stopReason : undefined;

    expect(actualContent).toEqual(expected);
    expect(actualStop).toBe(expectedStop);
  });

  it("maps pause_turn to end_turn and the context window stop to max_tokens", async () => {
    const paused = await sendAndCollect(
      ...namedEvents(MESSAGE_START, messageDelta("pause_turn", 1), MESSAGE_STOP),
    );
    const full = await sendAndCollect(
      ...namedEvents(MESSAGE_START, messageDelta("model_context_window_exceeded", 1), MESSAGE_STOP),
    );

    const expectedPaused = "end_turn";
    const expectedFull = "max_tokens";
    const pausedResult = collectStream(eventsOf(paused.entries));
    const fullResult = collectStream(eventsOf(full.entries));
    const actualPaused = pausedResult.isOk ? pausedResult.value.stopReason : undefined;
    const actualFull = fullResult.isOk ? fullResult.value.stopReason : undefined;

    expect(actualPaused).toBe(expectedPaused);
    expect(actualFull).toBe(expectedFull);
  });

  it("ends with an overloaded failure when an error event arrives after the 200", async () => {
    const { entries } = await sendAndCollect(
      ...namedEvents(MESSAGE_START, {
        type: "error",
        error: { type: "overloaded_error", message: "Overloaded" },
      }),
    );

    const expected = { kind: "http", status: 529 };
    const lastEntry = entries.at(-1);
    const actual = lastEntry?.isOk === false ? lastEntry.failure : undefined;

    expect(actual).toEqual(expected);
  });

  it("ends with a truncation failure when the body closes before message_stop", async () => {
    const { entries } = await sendAndCollect(
      ...namedEvents(MESSAGE_START, messageDelta("end_turn", 2)),
    );

    const expected = { kind: "network", code: "STREAM_TRUNCATED" };
    const lastEntry = entries.at(-1);
    const actual = lastEntry?.isOk === false ? lastEntry.failure : undefined;

    expect(actual).toEqual(expected);
  });

  it("returns the HTTP failure of a refused key without the key", async () => {
    const transport = createFakeTransport(() =>
      jsonResponse(401, {
        type: "error",
        error: { type: "authentication_error", message: `invalid x-api-key ${TEST_KEY}` },
        request_id: "req_1",
      }),
    );

    const expected = { kind: "http", status: 401 };
    const actual = await sendAnthropicMessages(createCall(ANTHROPIC), transport);
    const actualFailure = actual.isOk ? undefined : actual.failure;
    const actualLeak = actual.isOk ? true : actual.detail.includes(TEST_KEY.slice(4, 16));

    expect(actualFailure).toEqual(expected);
    expect(actualLeak).toBe(false);
  });

  it("sends the key in x-api-key and never sends sampling fields", async () => {
    const transport = createFakeTransport(() =>
      streamResponse(...namedEvents(MESSAGE_START, messageDelta("end_turn", 1), MESSAGE_STOP)),
    );
    const call = createCall(ANTHROPIC, {
      system: "Be brief.",
      temperature: 0.2,
      topP: 0.9,
      reasoning: { effort: "high", budgetTokens: 4096 },
      toolChoice: "required",
      messages: [
        {
          role: "assistant",
          content: [
            { type: "reasoning", text: "Plan.", signature: "sig==", origin: "anthropic-messages" },
            { type: "redacted_reasoning", data: "opaque", origin: "anthropic-messages" },
            { type: "redacted_reasoning", data: "foreign", origin: "openai-chat" },
            { type: "reasoning", text: "Other.", origin: "openai-chat" },
            { type: "text", text: "" },
            { type: "tool_call", id: "toolu_1", name: "read", input: { path: "a.ts" } },
          ],
        },
        {
          role: "user",
          content: [
            { type: "text", text: "Here:" },
            {
              type: "tool_result",
              toolCallId: "toolu_1",
              isError: false,
              content: [
                { type: "text", text: "body" },
                { type: "image", source: { kind: "url", url: "https://example.test/a.png" } },
              ],
            },
          ],
        },
      ],
    });

    await sendAnthropicMessages(call, transport);

    const expectedUrl = "https://api.anthropic.com/v1/messages";
    const expectedHeaders = {
      "x-api-key": TEST_KEY,
      "anthropic-version": ANTHROPIC_VERSION,
      "content-type": "application/json",
      accept: "text/event-stream",
    };
    const expectedBody = {
      model: ANTHROPIC.models[0],
      max_tokens: 16_384,
      system: "Be brief.",
      stream: true,
      tool_choice: { type: "any" },
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "high" },
      messages: [
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "Plan.", signature: "sig==" },
            { type: "redacted_thinking", data: "opaque" },
            { type: "tool_use", id: "toolu_1", name: "read", input: { path: "a.ts" } },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "toolu_1",
              is_error: false,
              content: [
                { type: "text", text: "body" },
                { type: "image", source: { type: "url", url: "https://example.test/a.png" } },
              ],
            },
            { type: "text", text: "Here:" },
          ],
        },
      ],
    };
    const actualUrl = transport.requests[0]?.url;
    const actualHeaders = sentHeaders(transport);
    const actualBody = sentBody(transport);

    expect(actualUrl).toBe(expectedUrl);
    expect(actualHeaders).toEqual(expectedHeaders);
    expect(actualBody).toEqual(expectedBody);
  });

  it("sends no x-api-key when the provider has no key", async () => {
    const transport = createFakeTransport(() =>
      streamResponse(...namedEvents(MESSAGE_START, messageDelta("end_turn", 1), MESSAGE_STOP)),
    );
    const call = {
      ...createCall(ANTHROPIC),
      connection: { baseUrl: ANTHROPIC.baseUrl, apiKey: "" },
    };

    await sendAnthropicMessages(call, transport);

    const actualHeaders = transport.requests[0]?.init.headers as Record<string, string>;

    expect(actualHeaders).not.toHaveProperty("x-api-key");
    expect(actualHeaders).not.toHaveProperty("authorization");
  });
});
