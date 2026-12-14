import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCooldownTracker } from "./fallback.policy.ts";
import { createSettingsApi } from "./settings.api.ts";
import { createSettingsService } from "./settings.service.ts";
import { createStatusRecorder } from "./status.recorder.ts";
import { createFakeTransport, jsonResponse, TEST_KEY } from "./upstream.fixtures.ts";

const NOW = Date.parse("2026-11-21T12:00:00Z");

type TestEnvelope = {
  ok: boolean;
  meta: { action: string; timestamp?: string };
  data: {
    variables: { name: string; isSet: boolean }[];
    providers: { id: string; enabled?: boolean }[];
    routes: unknown[];
    requests: { requestedModel: string }[];
    cooldowns: unknown[];
  };
  error: { status: number; code: string; errors: { field: string; line?: number }[] };
};

let directory: string;

beforeEach(async () => {
  directory = await fileSystem.mkdtemp(path.join(os.tmpdir(), "flex-patchbay-api-"));
});

afterEach(async () => {
  const target = await fileSystem.realpath(directory);
  const allowed = await fileSystem.realpath(os.tmpdir());

  if (!target.startsWith(`${allowed}${path.sep}`)) {
    throw new Error("test cleanup escaped the temporary directory");
  }

  await fileSystem.rm(target, { recursive: true, force: true });
});

function createApi(upstream: () => Response = () => jsonResponse(200, { data: [] })) {
  const transport = createFakeTransport(upstream);
  const recorder = createStatusRecorder(() => NOW);
  const api = createSettingsApi({
    settings: createSettingsService(directory, {}),
    readToken: async () => ({ isOk: true as const, value: "test-access-token" }),
    recorder,
    cooldowns: createCooldownTracker(() => NOW),
    transport,
  });
  const created = { api, transport, recorder };

  return created;
}

async function readEnvelope(response: Response): Promise<TestEnvelope> {
  const envelope = (await response.json()) as TestEnvelope;

  return envelope;
}

function send(method: string, route: string, body?: unknown): Request {
  const request = new Request(`http://127.0.0.1${route}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  return request;
}

describe("settings API", () => {
  it("saves a key to .env and answers only whether it is set", async () => {
    const { api } = createApi();

    const response = await api.request(send("PUT", "/api/keys/ZAI_API_KEY", { value: TEST_KEY }));
    const actualText = await response.text();
    const actualEnv = await fileSystem.readFile(path.join(directory, ".env"), "utf8");
    const actualBody = JSON.parse(actualText) as TestEnvelope;

    const expectedStatus = 200;
    const expectedVariable = expect.objectContaining({ name: "ZAI_API_KEY", isSet: true });

    expect(response.status).toBe(expectedStatus);
    expect(actualEnv).toContain(TEST_KEY);
    expect(actualBody).toMatchObject({ ok: true, meta: { action: "keys.save" } });
    expect(actualBody.data.variables).toContainEqual(expectedVariable);
    expect(actualText).not.toContain(TEST_KEY);
  });

  it("refuses a variable that no provider declares", async () => {
    const { api } = createApi();

    const response = await api.request(send("PUT", "/api/keys/NODE_OPTIONS", { value: "--x" }));
    const actualBody = await readEnvelope(response);

    const expectedStatus = 404;
    const expectedError = { ok: false, error: { status: 404, code: "NOT_FOUND" } };

    expect(response.status).toBe(expectedStatus);
    expect(actualBody).toMatchObject(expectedError);
  });

  it("refuses a key value on more than one line", async () => {
    const { api } = createApi();

    const response = await api.request(
      send("PUT", "/api/keys/ZAI_API_KEY", { value: "abc\nEVIL=1" }),
    );

    const expectedStatus = 400;

    expect(response.status).toBe(expectedStatus);
  });

  it("removes a key", async () => {
    const { api } = createApi();

    await api.request(send("PUT", "/api/keys/ZAI_API_KEY", { value: TEST_KEY }));
    const response = await api.request(send("DELETE", "/api/keys/ZAI_API_KEY"));
    const actualBody = await readEnvelope(response);

    const expectedVariable = { name: "ZAI_API_KEY", isSet: false, hosts: [], savedFor: [] };

    expect(actualBody.data.variables).toContainEqual(expectedVariable);
  });

  it("checks a moved preset with a pasted key, but never with the stored one", async () => {
    await fileSystem.writeFile(
      path.join(directory, "settings.json"),
      `${JSON.stringify({ version: 1, providers: [{ id: "zai", baseUrl: "https://other.example/v4" }], routes: [] })}\n`,
    );
    await fileSystem.writeFile(path.join(directory, ".env"), "ZAI_API_KEY='stored-key'\n");
    const { api, transport } = createApi(() => jsonResponse(401, {}));

    await api.request(send("POST", "/api/providers/zai/check"));
    const requestsWithStored = transport.requests.length;
    await api.request(
      send("POST", "/api/providers/zai/check", { values: { ZAI_API_KEY: TEST_KEY } }),
    );
    const actualSentAuthorization = new Headers(transport.requests[0]?.init.headers).get(
      "authorization",
    );

    expect(requestsWithStored).toBe(0);
    expect(actualSentAuthorization).toBe(`Bearer ${TEST_KEY}`);
  });

  it("checks a pasted key before it is saved, without echoing it", async () => {
    const { api, transport } = createApi(() =>
      jsonResponse(401, { error: { message: `Invalid API Key ${TEST_KEY}` } }),
    );

    const response = await api.request(
      send("POST", "/api/providers/zai/check", { values: { ZAI_API_KEY: TEST_KEY } }),
    );
    const actualText = await response.text();
    const actualBody = JSON.parse(actualText) as TestEnvelope;
    const actualSentAuthorization = new Headers(transport.requests[0]?.init.headers).get(
      "authorization",
    );

    const expectedCheck = { provider: "zai", key: "rejected" };

    expect(actualBody.data).toMatchObject(expectedCheck);
    expect(actualSentAuthorization).toBe(`Bearer ${TEST_KEY}`);
    expect(actualText).not.toContain(TEST_KEY.slice(0, 8));
  });

  it("refuses check values for a variable the provider does not use", async () => {
    const { api } = createApi();

    const response = await api.request(
      send("POST", "/api/providers/zai/check", { values: { GEMINI_API_KEY: "x" } }),
    );

    const expectedStatus = 400;

    expect(response.status).toBe(expectedStatus);
  });

  it("saves routes and names the key path of an invalid entry", async () => {
    const { api } = createApi();

    const saved = await api.request(
      send("PUT", "/api/routes", {
        routes: [{ model: "fast", chain: [{ provider: "zai", model: "glm-4.7-flash" }] }],
      }),
    );
    const refused = await api.request(
      send("PUT", "/api/routes", { routes: [{ model: "fast", chain: [{ provider: 7 }] }] }),
    );
    const actualSaved = await readEnvelope(saved);
    const actualRefused = await readEnvelope(refused);
    const actualFile = JSON.parse(
      await fileSystem.readFile(path.join(directory, "settings.json"), "utf8"),
    );

    const expectedRoutes = [
      { model: "fast", chain: [{ provider: "zai", model: "glm-4.7-flash" }] },
    ];
    const expectedRefusedStatus = 400;

    expect(actualSaved.data.routes).toEqual(expectedRoutes);
    expect(actualFile.routes).toEqual(expectedRoutes);
    expect(refused.status).toBe(expectedRefusedStatus);
    expect(actualRefused.error.errors[0]?.field).toContain("routes[0]");
  });

  it("activates a local provider over HTTP and answers the page with its models", async () => {
    const { api } = createApi(() =>
      jsonResponse(200, { object: "list", data: [{ id: "qwen3.5:4b" }] }),
    );

    const response = await api.request(send("POST", "/api/providers/ollama/detect"));
    const actual = await readEnvelope(response);
    const actualOllama = actual.data.providers.find((provider) => provider.id === "ollama");

    expect(response.status).toBe(200);
    expect(actualOllama).toMatchObject({ enabled: true, models: ["qwen3.5:4b"] });
  });

  it("refuses to activate a provider that uses a key", async () => {
    const { api } = createApi();

    const response = await api.request(send("POST", "/api/providers/zai/detect"));

    expect(response.status).toBe(400);
  });

  it("reports a broken settings file as a conflict with its line", async () => {
    await fileSystem.writeFile(
      path.join(directory, "settings.json"),
      '{\n  "version": 1,\n  oops\n}',
    );
    const { api } = createApi();

    const response = await api.request(send("GET", "/api/settings"));
    const actualBody = await readEnvelope(response);

    const expectedStatus = 409;
    const expectedLine = 3;

    expect(response.status).toBe(expectedStatus);
    expect(actualBody.error.errors[0]?.line).toBe(expectedLine);
    expect(actualBody.meta.timestamp).toMatch(/Z$/);
  });

  it("lists recent requests and active cooldowns", async () => {
    const { api, recorder } = createApi();

    recorder.begin({ protocol: "openai-chat", requestedModel: "fast", isStream: false });
    const response = await api.request(send("GET", "/api/status"));
    const actualBody = await readEnvelope(response);

    const expectedModel = "fast";

    expect(actualBody.data.requests[0]?.requestedModel).toBe(expectedModel);
    expect(actualBody.data.cooldowns).toEqual([]);
  });

  it("saves OpenRouter's free models with its key, and the page shows them", async () => {
    const listing = {
      data: [
        {
          id: "qwen/qwen4-coder:free",
          context_length: 262_144,
          pricing: { prompt: "0", completion: "0" },
          supported_parameters: ["tools"],
        },
      ],
    };
    const { api, transport } = createApi(() => jsonResponse(200, listing));

    const response = await api.request(
      send("PUT", "/api/keys/OPENROUTER_API_KEY", { value: TEST_KEY }),
    );
    const settingsText = await fileSystem.readFile(path.join(directory, "settings.json"), "utf8");
    const actualUrls = transport.requests.map((request) => request.url);

    const expectedUrl = "https://openrouter.ai/api/v1/models";

    expect(response.status).toBe(200);
    expect(actualUrls).toContain(expectedUrl);
    expect(settingsText).toContain("qwen/qwen4-coder:free");
  });

  it("serves status details with every known key redacted and long text capped", async () => {
    const { api, recorder } = createApi();
    await api.request(send("PUT", "/api/keys/ZAI_API_KEY", { value: TEST_KEY }));

    const trace = recorder.begin({
      protocol: "openai-chat",
      requestedModel: "fast",
      isStream: false,
    });
    trace.recordAttempt({
      provider: "openrouter",
      model: "free",
      isAnswered: false,
      failure: { kind: "http", status: 401 },
      detail: `OpenRouter: wrong key ${TEST_KEY}`,
    });
    trace.finish({ status: 502, detail: "x".repeat(5000) });
    const response = await api.request(send("GET", "/api/status"));
    const actualText = await response.text();
    const actualBody = JSON.parse(actualText) as { data: { requests: { detail: string }[] } };

    const expectedMaximum = 2001;

    expect(actualText).not.toContain(TEST_KEY);
    expect(actualBody.data.requests[0]?.detail.length).toBe(expectedMaximum);
  });
});
