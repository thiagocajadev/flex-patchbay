import { describe, expect, it } from "vitest";
import { type CheckOptions, checkProviders, type ProviderCheck } from "./provider.check.ts";
import { PROVIDER_PRESETS, type Provider, type ProviderRegistry } from "./provider.registry.ts";
import type { UpstreamTransport } from "./upstream.contract.ts";
import { dataLines, jsonResponse, streamResponse, TEST_KEY } from "./upstream.fixtures.ts";

type Route = (url: string) => Response;

type RoutedTransport = UpstreamTransport & { urls: string[]; bodies: string[] };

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

  const transport: RoutedTransport = {
    urls,
    bodies,
    fetch: async (input, init) => {
      urls.push(String(input));
      bodies.push(String(init?.body ?? ""));

      return route(String(input));
    },
  };

  return transport;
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
  const [check] = await checkProviders(registryOf(provider), keys, optionsWith(transport));
  const checked = { check: check as ProviderCheck, transport };

  return checked;
}

describe("checkProviders", () => {
  it("reports a missing key without sending any request", async () => {
    const { check, transport } = await checkOne(presetOf("groq"), () => new Response(), {});

    const expectedKey = "missing";
    const expectedDetail = "GROQ_API_KEY not set in .env";
    const expectedRequests = 0;

    expect(check.key).toBe(expectedKey);
    expect(check.detail).toBe(expectedDetail);
    expect(transport.urls.length).toBe(expectedRequests);
  });

  it("reads which configured models a validating /models lists", async () => {
    const groq = presetOf("groq");
    const { check, transport } = await checkOne(
      groq,
      () => jsonResponse(200, { object: "list", data: [{ id: "openai/gpt-oss-120b" }] }),
      { GROQ_API_KEY: TEST_KEY },
    );

    const expectedUrls = ["https://api.groq.com/openai/v1/models"];
    const expectedKey = "ok";
    const expectedModels = groq.models.map((id) => ({
      id,
      status: id === "openai/gpt-oss-120b" ? "listed" : "absent",
    }));

    expect(transport.urls).toEqual(expectedUrls);
    expect(check.key).toBe(expectedKey);
    expect(check.models).toEqual(expectedModels);
  });

  it("reports a refused key as rejected, with no key in the detail", async () => {
    const { check } = await checkOne(
      presetOf("groq"),
      () => jsonResponse(401, { error: { message: `Invalid API Key ${TEST_KEY}` } }),
      { GROQ_API_KEY: TEST_KEY },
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
      () => jsonResponse(200, { data: [{ id: "models/gemini-3.8-flash" }] }),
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

    const expectedListed = { id: "gemini-3.8-flash", status: "listed" };
    const expectedRefused = "rejected";

    expect(listed.check.models[0]).toEqual(expectedListed);
    expect(refused.check.key).toBe(expectedRefused);
  });

  it.each([{ error: "list unavailable" }, { data: [{ name: "openai/gpt-oss-120b" }] }])(
    "reports an unreachable provider when /models returns a malformed list",
    async (body) => {
      const groq = presetOf("groq");

      const { check } = await checkOne(groq, () => jsonResponse(200, body), {
        GROQ_API_KEY: TEST_KEY,
      });

      const expectedKey = "unreachable";
      const expectedModels = groq.models.map((id) => ({ id, status: "unknown" }));

      expect(check.key).toBe(expectedKey);
      expect(check.models).toEqual(expectedModels);
    },
  );

  it("matches a Mistral model by its alias", async () => {
    const { check } = await checkOne(
      presetOf("mistral"),
      () =>
        jsonResponse(200, {
          data: [{ id: "mistral-large-4-0", aliases: ["mistral-large-4", "mistral-large-latest"] }],
        }),
      { MISTRAL_API_KEY: TEST_KEY },
    );

    const expected = { id: "mistral-large-4", status: "listed" };

    expect(check.models[0]).toEqual(expected);
  });

  it("probes NVIDIA with a 1-token completion on its first model", async () => {
    const nvidia = presetOf("nvidia-nim");
    const { check, transport } = await checkOne(nvidia, () => finishedChat(), {
      NVIDIA_API_KEY: TEST_KEY,
    });

    const expectedUrls = ["https://integrate.api.nvidia.com/v1/chat/completions"];
    const expectedKey = "ok";
    const expectedModels = nvidia.models.map((id, position) => ({
      id,
      status: position === 0 ? "listed" : "unknown",
    }));
    const expectedMaxTokens = 1;
    const actualMaxTokens = JSON.parse(transport.bodies[0] ?? "{}").max_tokens;

    expect(transport.urls).toEqual(expectedUrls);
    expect(check.key).toBe(expectedKey);
    expect(check.models).toEqual(expectedModels);
    expect(actualMaxTokens).toBe(expectedMaxTokens);
  });

  it("marks only the probed model absent when the probe answers 404", async () => {
    const nvidia = presetOf("nvidia-nim");
    const { check } = await checkOne(
      nvidia,
      () => jsonResponse(404, { status: 404, title: "Not Found", detail: "Function not found" }),
      { NVIDIA_API_KEY: TEST_KEY },
    );

    const expectedKey = "ok";
    const expectedFirst = { id: nvidia.models[0], status: "absent" };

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

  it("checks Anthropic with x-api-key on /v1/models", async () => {
    const anthropic = presetOf("anthropic");
    const transport = createRoutedTransport(() =>
      jsonResponse(200, { data: [{ id: "claude-sonnet-5-5" }], has_more: false }),
    );
    let sentHeaders: unknown;
    const recording: UpstreamTransport = {
      fetch: async (input, init) => {
        sentHeaders = init?.headers;

        return transport.fetch(input, init);
      },
    };

    const [check] = await checkProviders(
      registryOf(anthropic),
      { ANTHROPIC_API_KEY: TEST_KEY },
      optionsWith(recording),
    );

    const expectedUrls = ["https://api.anthropic.com/v1/models?limit=1000"];
    const expectedFirst = { id: "claude-sonnet-5-5", status: "listed" };
    const expectedHeaders = { "x-api-key": TEST_KEY, "anthropic-version": "2026-10-21" };

    expect(transport.urls).toEqual(expectedUrls);
    expect(sentHeaders).toEqual(expectedHeaders);
    expect(check?.models[0]).toEqual(expectedFirst);
  });
});
