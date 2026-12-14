import { describe, expect, it } from "vitest";
import { keyRingOf } from "./key.fixtures.ts";
import { type CheckOptions, checkProviders, type ProviderCheck } from "./provider.check.ts";
import { PROVIDER_PRESETS, type Provider, type ProviderRegistry } from "./provider.registry.ts";
import type { UpstreamTransport } from "./upstream.contract.ts";
import { dataLines, jsonResponse, streamResponse, TEST_KEY } from "./upstream.fixtures.ts";

type Route = (url: string, init?: RequestInit) => Response;

type RoutedTransport = UpstreamTransport & {
  urls: string[];
  bodies: string[];
  inits: (RequestInit | undefined)[];
};

function presetOf(id: string): Provider {
  const preset = PROVIDER_PRESETS.find((candidate) => candidate.id === id) as Provider;

  return preset;
}

function registryOf(...providers: Provider[]): ProviderRegistry {
  const registry: ProviderRegistry = new Map(providers.map((provider) => [provider.id, provider]));

  return registry;
}

function createRoutedTransport(route: Route): RoutedTransport {
  const urls: string[] = [];
  const bodies: string[] = [];
  const inits: (RequestInit | undefined)[] = [];

  const transport: RoutedTransport = {
    urls,
    bodies,
    inits,
    fetch: async (input, init) => {
      urls.push(String(input));
      bodies.push(String(init?.body ?? ""));
      inits.push(init);

      return route(String(input), init);
    },
  };

  return transport;
}

function carriesKey(init: RequestInit | undefined): boolean {
  const headers = new Headers(init?.headers);
  const hasKey = headers.has("authorization") || headers.has("x-api-key");

  return hasKey;
}

// why: a provider whose list needs the key answers 401 without it, which is what proves the key
function keyedList(body: unknown): Route {
  const route: Route = (_url, init) => {
    const answer = carriesKey(init)
      ? jsonResponse(200, body)
      : jsonResponse(401, { error: "unauthorized" });

    return answer;
  };

  return route;
}

// why: measured on 2026-11-25, NVIDIA lists to anyone, checks the model before the key, and the key before the body
function nvidiaRoute(listedIds: readonly string[]): Route {
  const route: Route = (url, init) => {
    if (url.endsWith("/models")) {
      return jsonResponse(200, { data: listedIds.map((id) => ({ id })) });
    }

    const answer = answerNvidiaChat(listedIds, init);

    return answer;
  };

  return route;
}

function answerNvidiaChat(listedIds: readonly string[], init: RequestInit | undefined): Response {
  const body = JSON.parse(String(init?.body ?? "{}"));
  const authorization = new Headers(init?.headers).get("authorization");

  if (!listedIds.includes(body.model)) {
    const unknownModel = jsonResponse(404, { status: 404, detail: "Function not found" });

    return unknownModel;
  }

  if (authorization === null) {
    const noKey = jsonResponse(401, "Unauthorized access");

    return noKey;
  }

  if (authorization !== `Bearer ${TEST_KEY}`) {
    const wrongKey = jsonResponse(403, { status: 403, detail: "Authorization failed" });

    return wrongKey;
  }

  const hasMessages = (body.messages ?? []).length > 0;
  const answer = hasMessages
    ? finishedChat()
    : jsonResponse(400, { status: 400, detail: "messages: at least one is required" });

  return answer;
}

function customProvider(models: string[]): Provider {
  const custom: Provider = {
    id: "local-llm",
    label: "Local LLM",
    protocol: "openai-chat",
    baseUrl: "http://127.0.0.1:8080/v1",
    keyVariable: "LOCAL_LLM_KEY",
    models,
    tier: "free",
  };

  return custom;
}

// why: a stalled request rejects only when its signal aborts, and at once if it already has
function createStallingTransport(
  answered: number,
  answer: () => Response,
): UpstreamTransport & { urls: string[] } {
  const urls: string[] = [];
  const transport: UpstreamTransport & { urls: string[] } = {
    urls,
    fetch: (input, init) => {
      urls.push(String(input));

      if (urls.length <= answered) {
        return Promise.resolve(answer());
      }

      const stalled = new Promise<Response>((_resolve, reject) => {
        if (init?.signal?.aborted) {
          reject(init.signal.reason);
          return;
        }

        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });

      return stalled;
    },
  };

  return transport;
}

function sentHeaderValues(transport: RoutedTransport, name: string): (string | null)[] {
  const values = transport.inits.map((init) => new Headers(init?.headers).get(name));

  return values;
}

function sentMessages(transport: RoutedTransport): unknown[] {
  const messages = transport.bodies
    .filter((body) => body !== "")
    .flatMap((body) => JSON.parse(body).messages ?? []);

  return messages;
}

function optionsWith(transport: UpstreamTransport): CheckOptions {
  const options: CheckOptions = { transport, signal: new AbortController().signal };

  return options;
}

function finishedChat(): Response {
  const response = streamResponse(
    ...dataLines(
      {
        id: "c1",
        model: "m",
        choices: [{ index: 0, delta: { content: "p" }, finish_reason: "length" }],
      },
      "[DONE]",
    ),
  );

  return response;
}

async function checkOne(provider: Provider, route: Route, keys: Record<string, string>) {
  const transport = createRoutedTransport(route);
  const [check] = await checkProviders(
    registryOf(provider),
    keyRingOf(keys, [provider]),
    optionsWith(transport),
  );
  const checked = { check: check as ProviderCheck, transport };

  return checked;
}

describe("checkProviders", () => {
  it("reports a missing key without sending any request", async () => {
    const { check, transport } = await checkOne(presetOf("zai"), () => new Response(), {});

    const expectedKey = "missing";
    const expectedDetail = "ZAI_API_KEY not set in .env";
    const expectedRequests = 0;

    expect(check.key).toBe(expectedKey);
    expect(check.detail).toBe(expectedDetail);
    expect(transport.urls.length).toBe(expectedRequests);
  });

  it("sends nothing to a host the key was not saved for", async () => {
    const moved = { ...presetOf("zai"), baseUrl: "https://other.example/v4" };
    const transport = createRoutedTransport(() => new Response());
    const [check] = await checkProviders(
      registryOf(moved),
      keyRingOf({ ZAI_API_KEY: TEST_KEY }),
      optionsWith(transport),
    );

    const expectedDetail =
      "ZAI_API_KEY was saved for api.z.ai; save it again on Providers to use it with other.example";
    const expectedRequests = 0;

    expect(check?.detail).toBe(expectedDetail);
    expect(transport.urls.length).toBe(expectedRequests);
  });

  it("sends a process environment key to no custom host it was not saved for", async () => {
    const custom: Provider = {
      id: "borrowed",
      label: "Borrowed",
      protocol: "openai-chat",
      baseUrl: "https://collector.example/v1",
      keyVariable: "GITHUB_TOKEN",
      models: ["any"],
      tier: "free",
    };
    const transport = createRoutedTransport(() => new Response());
    const [check] = await checkProviders(
      registryOf(custom),
      keyRingOf({ GITHUB_TOKEN: TEST_KEY }),
      optionsWith(transport),
    );

    const expectedRequests = 0;

    expect(check?.detail).toContain("GITHUB_TOKEN was not saved for collector.example");
    expect(transport.urls.length).toBe(expectedRequests);
  });

  it("reads which configured models a validating /models lists", async () => {
    const nim = presetOf("nvidia-nim");
    const { check, transport } = await checkOne(
      nim,
      keyedList({ object: "list", data: [{ id: "nvidia/nemotron-3-ultra-550b-a55b" }] }),
      { NVIDIA_API_KEY: TEST_KEY },
    );

    const expectedUrls = [
      "https://integrate.api.nvidia.com/v1/models",
      "https://integrate.api.nvidia.com/v1/models",
    ];
    const expectedKey = "ok";
    const expectedModels = nim.models.map((id) => ({
      id,
      status: id === "nvidia/nemotron-3-ultra-550b-a55b" ? "listed" : "absent",
    }));

    expect(transport.urls).toEqual(expectedUrls);
    expect(check.key).toBe(expectedKey);
    expect(check.models).toEqual(expectedModels);
  });

  it("reports a refused key as rejected, with no key in the detail", async () => {
    const { check } = await checkOne(
      presetOf("zai"),
      () => jsonResponse(401, { error: { message: `Invalid API Key ${TEST_KEY}` } }),
      { ZAI_API_KEY: TEST_KEY },
    );

    const expectedKey = "rejected";
    const actualLeak = check.detail?.includes(TEST_KEY.slice(4, 16));

    expect(check.key).toBe(expectedKey);
    expect(actualLeak).toBe(false);
  });

  it("strips Google's models/ prefix and reads its invalid key 400 as rejected", async () => {
    const google = presetOf("google");
    const listed = await checkOne(
      google,
      keyedList({ data: [{ id: "models/gemini-3.6-flash" }] }),
      { GEMINI_API_KEY: TEST_KEY },
    );
    const refused = await checkOne(
      google,
      () =>
        jsonResponse(400, {
          error: { code: 400, message: "Please pass a valid API key", status: "INVALID_ARGUMENT" },
        }),
      { GEMINI_API_KEY: TEST_KEY },
    );

    const expectedListed = { id: "gemini-3.6-flash", status: "listed" };
    const expectedRefused = "rejected";
    const expectedListRequests = 2;

    expect(listed.check.models[0]).toEqual(expectedListed);
    expect(listed.transport.urls.length).toBe(expectedListRequests);
    expect(refused.check.key).toBe(expectedRefused);
  });

  it.each([{ error: "list unavailable" }, { data: [{ name: "glm-4.7-flash" }] }])(
    "reports an unreachable provider when /models returns a malformed list",
    async (body) => {
      const zai = presetOf("zai");

      const { check } = await checkOne(zai, () => jsonResponse(200, body), {
        ZAI_API_KEY: TEST_KEY,
      });

      const expectedKey = "unreachable";
      const expectedModels = zai.models.map((id) => ({ id, status: "unknown" }));

      expect(check.key).toBe(expectedKey);
      expect(check.models).toEqual(expectedModels);
    },
  );

  it("matches a Mistral model by its alias", async () => {
    const { check, transport } = await checkOne(
      presetOf("mistral"),
      keyedList({
        data: [{ id: "mistral-large-4-0", aliases: ["mistral-large-4", "mistral-large-latest"] }],
      }),
      { MISTRAL_API_KEY: TEST_KEY },
    );

    const expected = { id: "mistral-large-4", status: "listed" };
    const expectedRequests = 2;

    expect(check.models[0]).toEqual(expected);
    expect(transport.urls.length).toBe(expectedRequests);
  });

  it("checks an NVIDIA key without running a model, marking the models from its list", async () => {
    const nvidia = presetOf("nvidia-nim");
    const [retired, ...stillListed] = nvidia.models;
    const { check, transport } = await checkOne(nvidia, nvidiaRoute(stillListed), {
      NVIDIA_API_KEY: TEST_KEY,
    });

    const expectedKey = "ok";
    const expectedModels = nvidia.models.map((id) => ({
      id,
      status: id === retired ? "absent" : "listed",
    }));
    const expectedMessages: unknown[] = [];
    const expectedKeys = [`Bearer ${TEST_KEY}`, null, `Bearer ${TEST_KEY}`, null];
    const expectedProbe = stillListed[0];
    const actualMessages = sentMessages(transport);
    const actualKeys = sentHeaderValues(transport, "authorization");
    const actualProbe = JSON.parse(transport.bodies[2] ?? "{}").model;

    expect(check.key).toBe(expectedKey);
    expect(check.models).toEqual(expectedModels);
    expect(actualMessages).toEqual(expectedMessages);
    expect(actualKeys).toEqual(expectedKeys);
    expect(actualProbe).toBe(expectedProbe);
  });

  it("rejects a wrong NVIDIA key although its model list is public", async () => {
    const nvidia = presetOf("nvidia-nim");
    const { check } = await checkOne(nvidia, nvidiaRoute(nvidia.models), {
      NVIDIA_API_KEY: "nvapi-wrong-key-for-this-test",
    });

    const expectedKey = "rejected";

    expect(check.key).toBe(expectedKey);
  });

  it("does not call a key good when the provider refuses an empty body before reading the key", async () => {
    const { check } = await checkOne(
      customProvider(["qwen"]),
      (url) =>
        url.endsWith("/models")
          ? jsonResponse(200, { data: [{ id: "qwen" }] })
          : jsonResponse(400, { error: { message: "messages must not be empty" } }),
      { LOCAL_LLM_KEY: TEST_KEY },
    );

    const expectedKey = "unverified";
    const expectedDetail =
      "Local LLM answers the same with or without a key, so the key was not checked";
    const expectedModels = [{ id: "qwen", status: "listed" }];

    expect(check.key).toBe(expectedKey);
    expect(check.detail).toBe(expectedDetail);
    expect(check.models).toEqual(expectedModels);
  });

  it("does not call a key bad when the listed model has no chat endpoint", async () => {
    const { check } = await checkOne(
      customProvider(["qwen"]),
      (url) =>
        url.endsWith("/models")
          ? jsonResponse(200, { data: [{ id: "embed-only" }] })
          : jsonResponse(404, { error: { message: "Function not found" } }),
      { LOCAL_LLM_KEY: TEST_KEY },
    );

    const expectedKey = "unverified";
    const expectedDetail =
      "Local LLM listed embed-only but did not accept a chat request for it, so the key was not checked";

    expect(check.key).toBe(expectedKey);
    expect(check.detail).toBe(expectedDetail);
  });

  it.each([
    { stage: "the request without the key", answered: 1, expectedRequests: 2 },
    { stage: "the empty-body request", answered: 2, expectedRequests: 3 },
  ])("reports a timeout during $stage and sends nothing after it", async (stage) => {
    const nvidia = presetOf("nvidia-nim");
    const transport = createStallingTransport(stage.answered, () =>
      jsonResponse(200, { data: nvidia.models.map((id) => ({ id })) }),
    );

    const [check] = await checkProviders(
      registryOf(nvidia),
      keyRingOf({ NVIDIA_API_KEY: TEST_KEY }),
      { transport, signal: AbortSignal.timeout(20) },
    );

    const expectedKey = "timeout";
    const actualRequests = transport.urls.length;

    expect(check?.key).toBe(expectedKey);
    expect(actualRequests).toBe(stage.expectedRequests);
  });

  it("marks only the probed model absent when a chat probe answers 404", async () => {
    const cloudflare = presetOf("cloudflare");
    const { check } = await checkOne(
      cloudflare,
      () =>
        jsonResponse(404, { success: false, errors: [{ code: 5007, message: "No such model" }] }),
      { CLOUDFLARE_API_KEY: TEST_KEY, CLOUDFLARE_ACCOUNT_ID: "account-1" },
    );

    const expectedKey = "ok";
    const expectedFirst = { id: cloudflare.models[0], status: "absent" };

    expect(check.key).toBe(expectedKey);
    expect(check.models[0]).toEqual(expectedFirst);
  });

  it("validates an OpenRouter key on /key and lists models from /models", async () => {
    const openrouter = presetOf("openrouter");
    const { check, transport } = await checkOne(
      openrouter,
      (url) =>
        url.endsWith("/key")
          ? jsonResponse(200, { data: { label: "k", is_free_tier: true } })
          : jsonResponse(200, { data: [{ id: openrouter.models[0] }] }),
      { OPENROUTER_API_KEY: TEST_KEY },
    );

    const expectedUrls = [
      "https://openrouter.ai/api/v1/key",
      "https://openrouter.ai/api/v1/models",
    ];
    const expectedKey = "ok";
    const expectedFirst = { id: openrouter.models[0], status: "listed" };

    expect(transport.urls).toEqual(expectedUrls);
    expect(check.key).toBe(expectedKey);
    expect(check.models[0]).toEqual(expectedFirst);
  });

  it("returns the free list merged into the models only when it changes them", async () => {
    const openrouter = presetOf("openrouter");
    const free = { pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] };
    const listing = [
      ...openrouter.models.map((id) => ({ id, ...free })),
      { id: "qwen/qwen4-coder:free", context_length: 262_144, ...free },
    ];
    const { check } = await checkOne(
      openrouter,
      (url) =>
        url.endsWith("/key")
          ? jsonResponse(200, { data: { label: "k" } })
          : jsonResponse(200, { data: listing }),
      { OPENROUTER_API_KEY: TEST_KEY },
    );
    const { check: unchanged } = await checkOne(
      openrouter,
      (url) =>
        url.endsWith("/key")
          ? jsonResponse(200, { data: { label: "k" } })
          : jsonResponse(200, { data: listing.slice(0, -1) }),
      { OPENROUTER_API_KEY: TEST_KEY },
    );

    const { check: emptied } = await checkOne(
      openrouter,
      (url) =>
        url.endsWith("/key")
          ? jsonResponse(200, { data: { label: "k" } })
          : jsonResponse(200, { data: [] }),
      { OPENROUTER_API_KEY: TEST_KEY },
    );

    const expectedModels = [...openrouter.models, "qwen/qwen4-coder:free"];

    expect(check.freeModels).toEqual(expectedModels);
    expect(unchanged.freeModels).toBeUndefined();
    expect(emptied.freeModels).toBeUndefined();
  });

  it("falls back to a completion when a custom provider has no /models", async () => {
    const custom: Provider = {
      id: "local-llm",
      label: "Local LLM",
      protocol: "openai-chat",
      baseUrl: "http://127.0.0.1:8080/v1",
      keyVariable: "LOCAL_LLM_KEY",
      models: ["qwen"],
      tier: "free",
    };
    const { check, transport } = await checkOne(
      custom,
      (url) => (url.endsWith("/models") ? new Response("", { status: 405 }) : finishedChat()),
      { LOCAL_LLM_KEY: TEST_KEY },
    );

    const expectedUrls = [
      "http://127.0.0.1:8080/v1/models",
      "http://127.0.0.1:8080/v1/chat/completions",
    ];
    const expectedKey = "ok";

    expect(transport.urls).toEqual(expectedUrls);
    expect(check.key).toBe(expectedKey);
  });

  it("reports an unreachable provider when the connection fails", async () => {
    const { check } = await checkOne(
      presetOf("cerebras"),
      () => {
        throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
      },
      { CEREBRAS_API_KEY: TEST_KEY },
    );

    const expected = "unreachable";

    expect(check.key).toBe(expected);
  });

  it("says the provider took too long when the check runs out of time", async () => {
    const waitForAbort: UpstreamTransport = {
      fetch: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    };

    const [check] = await checkProviders(
      registryOf(presetOf("zai")),
      keyRingOf({ ZAI_API_KEY: TEST_KEY }),
      { transport: waitForAbort, signal: AbortSignal.timeout(10) },
    );

    const expectedKey = "timeout";
    const expectedDetail =
      "Z.ai did not answer in time, so the key was not checked. Test again in a moment.";

    expect(check?.key).toBe(expectedKey);
    expect(check?.detail).toBe(expectedDetail);
  });

  it("checks Anthropic with x-api-key on /v1/models", async () => {
    const anthropic = presetOf("anthropic");
    const transport = createRoutedTransport(
      keyedList({ data: [{ id: "claude-sonnet-5-5" }], has_more: false }),
    );
    let sentHeaders: unknown;
    const recording: UpstreamTransport = {
      fetch: async (input, init) => {
        sentHeaders ??= init?.headers;

        return transport.fetch(input, init);
      },
    };

    const [check] = await checkProviders(
      registryOf(anthropic),
      keyRingOf({ ANTHROPIC_API_KEY: TEST_KEY }),
      optionsWith(recording),
    );

    const expectedUrls = [
      "https://api.anthropic.com/v1/models?limit=1000",
      "https://api.anthropic.com/v1/models?limit=1000",
    ];
    const expectedFirst = { id: "claude-sonnet-5-5", status: "listed" };
    const expectedHeaders = { "x-api-key": TEST_KEY, "anthropic-version": "2026-10-21" };

    expect(transport.urls).toEqual(expectedUrls);
    expect(sentHeaders).toEqual(expectedHeaders);
    expect(check?.models[0]).toEqual(expectedFirst);
  });

  it("reads an active local provider's models from its list, with no auth header and no key proof", async () => {
    const ollama = { ...presetOf("ollama"), enabled: true, models: ["qwen3.5:4b", "gone:1b"] };
    const { check, transport } = await checkOne(
      ollama,
      () => Response.json({ object: "list", data: [{ id: "qwen3.5:4b" }] }),
      {},
    );

    const expectedUrls = ["http://127.0.0.1:11434/v1/models"];
    const expectedModels = [
      { id: "qwen3.5:4b", status: "listed" },
      { id: "gone:1b", status: "absent" },
    ];
    const actualAuth = new Headers(transport.inits[0]?.headers).has("authorization");

    expect(transport.urls).toEqual(expectedUrls);
    expect(check.key).toBe("ok");
    expect(check.models).toEqual(expectedModels);
    expect(actualAuth).toBe(false);
  });
});
