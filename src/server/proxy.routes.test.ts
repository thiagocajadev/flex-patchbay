import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { createCooldownTracker } from "./fallback.policy.ts";
import { createProxyRoutes } from "./proxy.routes.ts";
import type { LoadedSettings, SettingsResult } from "./settings.contract.ts";
import { createStatusRecorder } from "./status.recorder.ts";
import {
  createFakeTransport,
  dataLines,
  jsonResponse,
  streamResponse,
  TEST_KEY,
} from "./upstream.fixtures.ts";

const NOW = Date.parse("2026-11-21T12:00:00Z");
const SETTINGS: LoadedSettings = {
  directory: "/settings",
  keys: { GROQ_API_KEY: TEST_KEY },
  settings: {
    version: 1,
    providers: [],
    routes: [
      { model: "fast", chain: [{ provider: "groq", model: "openai/gpt-oss-120b" }] },
      { model: "claude-*", chain: [{ provider: "groq", model: "openai/gpt-oss-20b" }] },
      { model: "gemini", chain: [{ provider: "google", model: "gemini-flash" }] },
    ],
  },
};
const USER_TURN = [{ role: "user", content: "Hello" }];
const GROQ_FREE_IDS = ["groq/openai/gpt-oss-120b", "groq/openai/gpt-oss-20b"];

function chatChunk(delta: Record<string, unknown>, finishReason: string | null = null): object {
  const payload = {
    id: "chatcmpl-1",
    model: "openai/gpt-oss-120b",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };

  return payload;
}

function answeringUpstream(): Response {
  const response = streamResponse(
    ...dataLines(
      chatChunk({ role: "assistant", content: "Hi there" }, "stop"),
      { id: "chatcmpl-1", choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } },
      "[DONE]",
    ),
  );

  return response;
}

function createProxy(options: {
  upstream?: () => Response | Promise<Response>;
  settings?: SettingsResult<LoadedSettings>;
  cooldowns?: ReturnType<typeof createCooldownTracker>;
  clock?: () => number;
  heartbeatMs?: number;
  statusHoldMs?: number;
}) {
  const clock = options.clock ?? (() => NOW);
  const transport = createFakeTransport(options.upstream ?? answeringUpstream);
  const recorder = createStatusRecorder(clock);
  const proxy = createProxyRoutes({
    loadSettings: async () => options.settings ?? { isOk: true, value: SETTINGS },
    cooldowns: options.cooldowns ?? createCooldownTracker(clock),
    recorder,
    transport,
    clock,
    heartbeatMs: options.heartbeatMs ?? 60_000,
    statusHoldMs: options.statusHoldMs,
  });
  const created = { proxy, recorder, transport };

  return created;
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  const request = new Request(`http://127.0.0.1${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

  return request;
}

describe("proxy endpoints", () => {
  it("streams a Chat Completions answer through the route and records who answered", async () => {
    const { proxy, recorder } = createProxy({});

    const response = await proxy.request(
      post("/v1/chat/completions", { model: "fast", messages: USER_TURN, stream: true }),
    );
    const actualBody = await response.text();

    const expectedStatus = 200;
    const expectedType = "text/event-stream; charset=utf-8";
    const expectedAnsweredBy = { provider: "groq", model: "openai/gpt-oss-120b" };
    const actualRecord = recorder.list()[0];

    expect(response.status).toBe(expectedStatus);
    expect(response.headers.get("content-type")).toBe(expectedType);
    expect(actualBody).toContain("Hi there");
    expect(actualBody).toContain("data: [DONE]");
    expect(actualRecord?.answeredBy).toEqual(expectedAnsweredBy);
    expect(actualRecord?.status).toBe(expectedStatus);
  });

  it("streams an Anthropic Messages answer that ends with message_stop", async () => {
    const { proxy } = createProxy({});

    const response = await proxy.request(
      post("/v1/messages?beta=true", {
        model: "claude-sonnet-5-5",
        max_tokens: 100,
        messages: USER_TURN,
        stream: true,
      }),
    );
    const actualBody = await response.text();

    const expectedStatus = 200;

    expect(response.status).toBe(expectedStatus);
    expect(actualBody).toContain("event: message_stop");
    expect(actualBody).toContain("Hi there");
  });

  it("streams a Responses answer that ends with response.completed", async () => {
    const { proxy } = createProxy({});

    const response = await proxy.request(
      post("/v1/responses", { model: "fast", input: "Hello", stream: true }),
    );
    const actualBody = await response.text();

    const expectedStatus = 200;

    expect(response.status).toBe(expectedStatus);
    expect(actualBody).toContain("response.completed");
  });

  it("answers a request without stream as one JSON body", async () => {
    const { proxy } = createProxy({});

    const response = await proxy.request(
      post("/v1/messages", { model: "claude-haiku-5-5", max_tokens: 100, messages: USER_TURN }),
    );
    const actualBody = await response.json();

    const expectedBody = {
      type: "message",
      role: "assistant",
      model: "claude-haiku-5-5",
      content: [{ type: "text", text: "Hi there" }],
    };

    expect(actualBody).toMatchObject(expectedBody);
  });

  it("refuses a model with no route with 404 in the protocol's own envelope", async () => {
    const { proxy, recorder } = createProxy({});

    const response = await proxy.request(
      post("/v1/messages", { model: "gpt-6", max_tokens: 10, messages: USER_TURN }),
    );
    const actualBody = await response.json();

    const expectedStatus = 404;
    const expectedBody = { type: "error", error: { type: "not_found_error" } };
    const expectedRecord = { requestedModel: "gpt-6", status: 404 };
    const actualRecord = recorder.list()[0];

    expect(response.status).toBe(expectedStatus);
    expect(actualBody).toMatchObject(expectedBody);
    expect(actualRecord).toMatchObject(expectedRecord);
  });

  it("answers 503 naming the variable when no provider of the route has a key", async () => {
    const { proxy } = createProxy({});

    const response = await proxy.request(
      post("/v1/chat/completions", { model: "gemini", messages: USER_TURN }),
    );
    const actualBody = (await response.json()) as { error: { message: string } };

    const expectedStatus = 503;
    const expectedVariable = "GEMINI_API_KEY";

    expect(response.status).toBe(expectedStatus);
    expect(actualBody.error.message).toContain(expectedVariable);
  });

  it("answers 429 with retry-after while every entry of the route cools down", async () => {
    const cooldowns = createCooldownTracker(() => NOW);

    cooldowns.coolDown(
      { provider: "groq", model: "openai/gpt-oss-120b" },
      { scope: "provider", durationMs: 90_000 },
    );

    const { proxy } = createProxy({ cooldowns });

    const response = await proxy.request(
      post("/v1/chat/completions", { model: "fast", messages: USER_TURN }),
    );

    const expectedStatus = 429;
    const expectedRetryAfter = "90";

    expect(response.status).toBe(expectedStatus);
    expect(response.headers.get("retry-after")).toBe(expectedRetryAfter);
  });

  it("answers a stream that fails before any content with a real error status and no key", async () => {
    const { proxy } = createProxy({
      upstream: () => jsonResponse(401, { error: { message: `Invalid key ${TEST_KEY}` } }),
    });

    const response = await proxy.request(
      post("/v1/chat/completions", { model: "fast", messages: USER_TURN, stream: true }),
    );
    const actualBody = await response.text();

    const expectedStatus = 502;
    const expectedType = "application/json";

    expect(response.status).toBe(expectedStatus);
    expect(response.headers.get("content-type")).toBe(expectedType);
    expect(actualBody).not.toContain(TEST_KEY);
    expect(actualBody).not.toContain(TEST_KEY.slice(0, 8));
  });

  it("refuses a body that is not JSON with 400", async () => {
    const { proxy } = createProxy({});

    const response = await proxy.request(post("/v1/responses", "{not json"));

    const expectedStatus = 400;

    expect(response.status).toBe(expectedStatus);
  });

  it("answers 503 with the settings error when the settings file is invalid", async () => {
    const { proxy } = createProxy({
      settings: {
        isOk: false,
        error: {
          file: "/settings/settings.json",
          line: 3,
          reason: "Unexpected token",
          fix: "fix the JSON",
        },
      },
    });

    const response = await proxy.request(
      post("/v1/chat/completions", { model: "fast", messages: USER_TURN }),
    );
    const actualBody = (await response.json()) as { error: { message: string } };

    const expectedStatus = 503;
    const expectedLocation = "/settings/settings.json:3";

    expect(response.status).toBe(expectedStatus);
    expect(actualBody.error.message).toContain(expectedLocation);
  });

  it("estimates input tokens when the route leads to an OpenAI-compatible provider", async () => {
    const { proxy, transport } = createProxy({});

    const response = await proxy.request(
      post("/v1/messages/count_tokens", { model: "claude-opus-5-5", messages: USER_TURN }),
    );
    const actualBody = (await response.json()) as { input_tokens: number };

    const expectedUpstreamCalls = 0;

    expect(actualBody.input_tokens).toBeGreaterThan(0);
    expect(transport.requests.length).toBe(expectedUpstreamCalls);
  });

  it("lists the route names, without patterns, then the free models a key reaches, in a shape both clients accept", async () => {
    const { proxy } = createProxy({});

    const response = await proxy.request(new Request("http://127.0.0.1/v1/models"));
    const actualBody = (await response.json()) as Record<string, unknown> & {
      data: { id: string }[];
    };

    const expectedIds = ["fast", "gemini", "groq/openai/gpt-oss-120b", "groq/openai/gpt-oss-20b"];
    const actualIds = actualBody.data.map((model) => model.id);
    const expectedShape = {
      object: "list",
      has_more: false,
      first_id: "fast",
      last_id: "groq/openai/gpt-oss-20b",
    };

    expect(actualIds).toEqual(expectedIds);
    expect(actualBody).toMatchObject(expectedShape);
    expect(actualBody.data[0]).toMatchObject({
      object: "model",
      type: "model",
      owned_by: "flex-patchbay",
    });
    expect(actualBody.data[2]).toMatchObject({ display_name: "openai/gpt-oss-120b · Groq" });
  });

  it("sends a request naming a free model to that provider and model first", async () => {
    const { proxy, transport, recorder } = createProxy({});

    const response = await proxy.request(
      post("/v1/chat/completions", { model: "groq/openai/gpt-oss-20b", messages: USER_TURN }),
    );
    const actualModels = transport.requests.map(
      (request) => (JSON.parse(String(request.init.body)) as { model: string }).model,
    );

    const expectedStatus = 200;
    const expectedModels = ["openai/gpt-oss-20b"];
    const expectedAnsweredBy = { provider: "groq", model: "openai/gpt-oss-20b" };

    expect(response.status).toBe(expectedStatus);
    expect(actualModels).toEqual(expectedModels);
    expect(recorder.list()[0]?.answeredBy).toEqual(expectedAnsweredBy);
  });

  it.each([
    [[{ model: "*", chain: [{ provider: "groq" }] }], ["auto", ...GROQ_FREE_IDS]],
    [
      [
        { model: "auto", chain: [{ provider: "groq" }] },
        { model: "*", chain: [{ provider: "groq" }] },
      ],
      ["auto", ...GROQ_FREE_IDS],
    ],
    [[{ model: "claude-*", chain: [{ provider: "groq" }] }], GROQ_FREE_IDS],
  ])("lists auto once when a catch-all route exists: %j", async (routes, expectedIds) => {
    const withRoutes: LoadedSettings = { ...SETTINGS, settings: { ...SETTINGS.settings, routes } };
    const { proxy } = createProxy({ settings: { isOk: true, value: withRoutes } });

    const response = await proxy.request(new Request("http://127.0.0.1/v1/models"));
    const actualBody = (await response.json()) as { data: { id: string }[] };
    const actualIds = actualBody.data.map((model) => model.id);

    expect(actualIds).toEqual(expectedIds);
  });

  it("holds a ping before content, so a chain that fails late still gets a real status", async () => {
    const { proxy } = createProxy({
      upstream: async () => {
        await delay(80);

        return jsonResponse(401, { error: { message: "bad key" } });
      },
      heartbeatMs: 10,
    });

    const response = await proxy.request(
      post("/v1/messages", {
        model: "claude-x",
        max_tokens: 10,
        messages: USER_TURN,
        stream: true,
      }),
    );

    const expectedStatus = 502;

    expect(response.status).toBe(expectedStatus);
  });

  it("sends pings once the hold ends, so a long wait keeps the harness connected", async () => {
    const { proxy } = createProxy({
      upstream: async () => {
        await delay(120);

        return answeringUpstream();
      },
      clock: Date.now,
      heartbeatMs: 10,
      statusHoldMs: 30,
    });

    const response = await proxy.request(
      post("/v1/messages", {
        model: "claude-x",
        max_tokens: 10,
        messages: USER_TURN,
        stream: true,
      }),
    );
    const actualBody = await response.text();

    const expectedStatus = 200;

    expect(response.status).toBe(expectedStatus);
    expect(actualBody).toContain("event: ping");
    expect(actualBody).toContain("Hi there");
  });

  it("records a stream that breaks after content with the failure status", async () => {
    const { proxy, recorder } = createProxy({
      upstream: () => streamResponse(...dataLines(chatChunk({ role: "assistant", content: "Hi" }))),
    });

    const response = await proxy.request(
      post("/v1/chat/completions", { model: "fast", messages: USER_TURN, stream: true }),
    );
    await response.text();

    const expectedResponseStatus = 200;
    const actualRecordedStatus = recorder.list()[0]?.status;

    expect(response.status).toBe(expectedResponseStatus);
    expect(actualRecordedStatus).not.toBe(200);
  });

  it("answers 429 with retry-after when every entry hit its rate limit during the request", async () => {
    const { proxy } = createProxy({
      upstream: () =>
        new Response(JSON.stringify({ error: { message: "slow down" } }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "30" },
        }),
    });

    const response = await proxy.request(
      post("/v1/chat/completions", { model: "fast", messages: USER_TURN }),
    );

    const expectedStatus = 429;
    const expectedRetryAfter = "30";

    expect(response.status).toBe(expectedStatus);
    expect(response.headers.get("retry-after")).toBe(expectedRetryAfter);
  });

  it("tells the harness not to retry an error only a settings change can fix", async () => {
    const { proxy } = createProxy({});

    const response = await proxy.request(
      post("/v1/messages", { model: "gemini", max_tokens: 10, messages: USER_TURN }),
    );
    const actualBody = (await response.json()) as { error: { type: string } };

    const expectedHeader = "false";
    const expectedType = "api_error";

    expect(response.headers.get("x-should-retry")).toBe(expectedHeader);
    expect(actualBody.error.type).toBe(expectedType);
  });

  it.each([
    [404, ["groq openai/gpt-oss-120b", "groq openai/gpt-oss-20b"]],
    [401, ["groq openai/gpt-oss-120b", "google gemini-3.8-flash"]],
  ])("after a %i on an automatic entry, tries %j", async (failedStatus, expectedCalls) => {
    const automatic: LoadedSettings = {
      ...SETTINGS,
      keys: { GROQ_API_KEY: TEST_KEY, GEMINI_API_KEY: TEST_KEY },
      settings: {
        ...SETTINGS.settings,
        routes: [{ model: "*", chain: [{ provider: "groq" }, { provider: "google" }] }],
      },
    };
    let calls = 0;
    const { proxy, transport } = createProxy({
      settings: { isOk: true, value: automatic },
      upstream: () => {
        calls += 1;

        const answer =
          calls === 1
            ? jsonResponse(failedStatus, { error: { message: "refused" } })
            : answeringUpstream();

        return answer;
      },
    });

    const response = await proxy.request(
      post("/v1/chat/completions", { model: "auto", messages: USER_TURN }),
    );
    const actualCalls = transport.requests.map((request) => {
      const host = new URL(request.url).hostname.includes("groq") ? "groq" : "google";
      const body = JSON.parse(String(request.init.body)) as { model: string };
      const call = `${host} ${body.model}`;

      return call;
    });

    const expectedStatus = 200;

    expect(response.status).toBe(expectedStatus);
    expect(actualCalls).toEqual(expectedCalls);
  });

  it("refuses a model with no route in the OpenAI envelope on Chat and Responses", async () => {
    const { proxy } = createProxy({});

    const chat = await proxy.request(
      post("/v1/chat/completions", { model: "gpt-6", messages: USER_TURN }),
    );
    const responses = await proxy.request(post("/v1/responses", { model: "gpt-6", input: "Hi" }));
    const actualBodies = [await chat.json(), await responses.json()];

    const expectedBody = { error: { type: "invalid_request_error", code: "model_not_routed" } };

    expect(chat.status).toBe(404);
    expect(responses.status).toBe(404);
    expect(actualBodies[0]).toMatchObject(expectedBody);
    expect(actualBodies[1]).toMatchObject(expectedBody);
  });

  // why: regression for 2026-11-26, when Claude Code's 400 never showed on Status and a capture server was needed to find it
  it("records a body the parser refuses, with the model it names", async () => {
    const { proxy, recorder } = createProxy({});

    const response = await proxy.request(
      post("/v1/messages", {
        model: "nemotron",
        stream: true,
        messages: [{ role: "tool", content: "x" }],
      }),
    );
    const actualRecords = recorder.list();

    const expectedRecord = {
      protocol: "anthropic-messages",
      requestedModel: "nemotron",
      isStream: true,
      status: 400,
      detail: expect.stringContaining("messages[0].role"),
    };

    expect(response.status).toBe(400);
    expect(actualRecords).toHaveLength(1);
    expect(actualRecords[0]).toMatchObject(expectedRecord);
  });

  it("records a body that is not JSON, with no model", async () => {
    const { proxy, recorder } = createProxy({});

    await proxy.request(post("/v1/messages", "{ not json"));
    const actualRecords = recorder.list();

    const expectedRecord = {
      protocol: "anthropic-messages",
      requestedModel: "",
      status: 400,
      detail: "the request body is not valid JSON",
    };

    expect(actualRecords).toHaveLength(1);
    expect(actualRecords[0]).toMatchObject(expectedRecord);
  });
});
