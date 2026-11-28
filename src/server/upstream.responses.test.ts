import { describe, expect, it } from "vitest";
import { collectStream } from "./conversation.stream.ts";
import { PROVIDER_PRESETS, type Provider } from "./provider.registry.ts";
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
import { sendOpenAiResponses } from "./upstream.responses.ts";

const OPENAI = PROVIDER_PRESETS.find((preset) => preset.id === "openai") as Provider;
const CREATED = { type: "response.created", response: { id: "resp_1", model: "gpt-6.2-sol" } };
const USAGE = {
  input_tokens: 370,
  output_tokens: 50,
  input_tokens_details: { cached_tokens: 128 },
  output_tokens_details: { reasoning_tokens: 30 },
};

async function sendAndCollect(...lines: string[]) {
  const transport = createFakeTransport(() => streamResponse(...lines));
  const result = await sendOpenAiResponses(createCall(OPENAI), transport);
  const entries = result.isOk ? await collectEntries(result.events) : [];
  const collected = { result, entries, transport };

  return collected;
}

describe("sendOpenAiResponses", () => {
  it("posts to /responses with the key as a bearer token and the Responses body", async () => {
    const { transport } = await sendAndCollect(
      ...namedEvents(CREATED, { type: "response.completed", response: { usage: USAGE } }),
    );

    const expectedUrl = "https://api.openai.com/v1/responses";
    const expectedAuthorization = `Bearer ${TEST_KEY}`;
    const actualBody = sentBody(transport);

    expect(transport.requests[0]?.url).toBe(expectedUrl);
    expect(sentHeaders(transport).authorization).toBe(expectedAuthorization);
    expect(actualBody.store).toBe(false);
    expect(actualBody.input).toEqual([
      { role: "user", content: [{ type: "input_text", text: "hi" }] },
    ]);
  });

  it("streams a reasoning summary, text and usage into a response the collector accepts", async () => {
    const { entries } = await sendAndCollect(
      ...namedEvents(
        CREATED,
        { type: "response.in_progress", response: { id: "resp_1" } },
        {
          type: "response.output_item.added",
          output_index: 0,
          item: { type: "reasoning", id: "rs_1" },
        },
        {
          type: "response.reasoning_summary_text.delta",
          output_index: 0,
          summary_index: 0,
          delta: "Plan",
        },
        {
          type: "response.reasoning_summary_text.delta",
          output_index: 0,
          summary_index: 0,
          delta: " it.",
        },
        {
          type: "response.output_item.done",
          output_index: 0,
          item: { type: "reasoning", id: "rs_1" },
        },
        {
          type: "response.output_item.added",
          output_index: 1,
          item: { type: "message", id: "msg_1" },
        },
        { type: "response.output_text.delta", output_index: 1, content_index: 0, delta: "Hello" },
        { type: "response.output_text.delta", output_index: 1, content_index: 0, delta: " there" },
        {
          type: "response.output_item.done",
          output_index: 1,
          item: { type: "message", id: "msg_1" },
        },
        { type: "response.completed", response: { id: "resp_1", usage: USAGE } },
      ),
    );

    const expected = {
      isOk: true,
      value: {
        id: "resp_1",
        model: "gpt-6.2-sol",
        content: [
          { type: "reasoning", text: "Plan it.", signature: undefined, origin: "openai-responses" },
          { type: "text", text: "Hello there" },
        ],
        stopReason: "end_turn",
        usage: { inputTokens: 370, outputTokens: 50, cacheReadTokens: 128, reasoningTokens: 30 },
      },
    };
    const actual = collectStream(eventsOf(entries));

    expect(actual).toEqual(expected);
  });

  it("builds a function call from its argument deltas and ends the turn as tool_use", async () => {
    const callItem = { type: "function_call", id: "fc_1", call_id: "call_a", name: "read_file" };
    const { entries } = await sendAndCollect(
      ...namedEvents(
        CREATED,
        {
          type: "response.output_item.added",
          output_index: 0,
          item: { ...callItem, arguments: "" },
        },
        { type: "response.function_call_arguments.delta", output_index: 0, delta: '{"path":' },
        { type: "response.function_call_arguments.delta", output_index: 0, delta: '"a.ts"}' },
        {
          type: "response.output_item.done",
          output_index: 0,
          item: { ...callItem, arguments: '{"path":"a.ts"}' },
        },
        { type: "response.completed", response: { usage: USAGE } },
      ),
    );

    const expectedContent = [
      { type: "tool_call", id: "call_a", name: "read_file", input: { path: "a.ts" } },
    ];
    const expectedStop = "tool_use";
    const actual = collectStream(eventsOf(entries));

    expect(actual.isOk && actual.value.content).toEqual(expectedContent);
    expect(actual.isOk && actual.value.stopReason).toBe(expectedStop);
  });

  it("takes the arguments from output_item.done when no delta carried them", async () => {
    const callItem = { type: "function_call", call_id: "call_b", name: "list" };
    const { entries } = await sendAndCollect(
      ...namedEvents(
        CREATED,
        { type: "response.output_item.added", output_index: 0, item: callItem },
        {
          type: "response.output_item.done",
          output_index: 0,
          item: { ...callItem, arguments: '{"dir":"/"}' },
        },
        { type: "response.completed", response: { usage: USAGE } },
      ),
    );

    const expectedContent = [
      { type: "tool_call", id: "call_b", name: "list", input: { dir: "/" } },
    ];
    const actual = collectStream(eventsOf(entries));

    expect(actual.isOk && actual.value.content).toEqual(expectedContent);
  });

  it("ends a response cut by max_output_tokens as max_tokens", async () => {
    const { entries } = await sendAndCollect(
      ...namedEvents(
        CREATED,
        { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "Long" },
        {
          type: "response.incomplete",
          response: { incomplete_details: { reason: "max_output_tokens" }, usage: USAGE },
        },
      ),
    );

    const expectedStop = "max_tokens";
    const actual = collectStream(eventsOf(entries));

    expect(actual.isOk && actual.value.stopReason).toBe(expectedStop);
  });

  it.each([
    [
      "response.failed with a rate limit",
      {
        type: "response.failed",
        response: { error: { code: "rate_limit_exceeded", message: "Slow down" } },
      },
      { kind: "http", status: 429 },
    ],
    [
      "response.failed out of credit",
      {
        type: "response.failed",
        response: { error: { code: "insufficient_quota", message: "Add credits" } },
      },
      { kind: "http", status: 402 },
    ],
    [
      "an error event",
      { type: "error", code: "server_error", message: "Oops" },
      { kind: "http", status: 500 },
    ],
  ])("fails on %s with the status the fallback reads", async (_, failedEvent, expectedFailure) => {
    const { entries } = await sendAndCollect(...namedEvents(CREATED, failedEvent));

    const last = entries.at(-1);
    const actualFailure = last !== undefined && !last.isOk ? last.failure : undefined;

    expect(actualFailure).toEqual(expectedFailure);
  });

  it("fails a stream that ends before response.completed", async () => {
    const { entries } = await sendAndCollect(
      ...namedEvents(CREATED, {
        type: "response.output_text.delta",
        output_index: 0,
        content_index: 0,
        delta: "Hal",
      }),
    );

    const expectedCode = "STREAM_TRUNCATED";
    const last = entries.at(-1);
    const actualCode =
      last !== undefined && !last.isOk && last.failure.kind === "network"
        ? last.failure.code
        : undefined;

    expect(actualCode).toBe(expectedCode);
  });

  it("returns the HTTP failure of the request itself", async () => {
    const transport = createFakeTransport(() =>
      jsonResponse(429, { error: { message: "You have no credits remaining.", code: null } }),
    );

    const expectedFailure = { kind: "http", status: 402 };
    const result = await sendOpenAiResponses(createCall(OPENAI), transport);
    const actualFailure = result.isOk ? undefined : result.failure;

    expect(actualFailure).toEqual(expectedFailure);
  });
});
