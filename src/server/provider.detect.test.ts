import { describe, expect, it } from "vitest";
import type { KeyRing } from "./key.binding.ts";
import { keyRingOf } from "./key.fixtures.ts";
import { activateProvider } from "./provider.activate.ts";
import { detectModels } from "./provider.detect.ts";
import {
  buildProviderRegistry,
  PROVIDER_PRESETS,
  type Provider,
  type ProviderSetting,
} from "./provider.registry.ts";
import type { RouteSetting } from "./route.resolve.ts";
import type { LoadedSettings, SettingsResult } from "./settings.contract.ts";
import type { SettingsService } from "./settings.service.ts";
import { createFakeTransport, jsonResponse } from "./upstream.fixtures.ts";

const OLLAMA = PROVIDER_PRESETS.find((preset) => preset.id === "ollama") as Provider;
const INSTALLED = {
  object: "list",
  data: [
    { id: "qwen3.5:4b-q4_K_M", object: "model" },
    { id: "mimo-v2.6:9b-q4_K_M", object: "model" },
  ],
};

function registryOf(providers: ProviderSetting[]): Provider[] {
  const registry = buildProviderRegistry(providers);
  const listed = registry.isOk ? [...registry.value.values()] : [];

  return listed;
}

function isKeyRing(keys: Record<string, string> | KeyRing): keys is KeyRing {
  const isRing = typeof keys.values === "object" && typeof keys.bindings === "object";

  return isRing;
}

function failingTransport() {
  const transport = {
    requests: [] as unknown[],
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
  };

  return transport;
}

function createFakeSettings(
  routes: RouteSetting[],
  initialProviders: ProviderSetting[] = [],
  keys: Record<string, string> | KeyRing = {},
) {
  const savedProviders: ProviderSetting[][] = [];
  let currentRoutes = routes;
  let isRouteSaveRefused = false;
  const savedRoutes: RouteSetting[][] = [];
  const load = async (): Promise<SettingsResult<LoadedSettings>> => ({
    isOk: true,
    value: {
      directory: "/settings",
      keys: isKeyRing(keys)
        ? keys
        : keyRingOf(keys, registryOf(savedProviders.at(-1) ?? initialProviders)),
      settings: {
        version: 1,
        providers: savedProviders.at(-1) ?? initialProviders,
        routes: currentRoutes,
      },
    },
  });
  const settings = {
    load,
    saveProviders: async (providers: ProviderSetting[]) => {
      savedProviders.push(providers);

      return { isOk: true as const, value: {} };
    },
    saveRoutes: async (next: RouteSetting[]) => {
      if (isRouteSaveRefused) {
        return { isOk: false as const, error: { reason: "settings.json is read-only" } };
      }

      savedRoutes.push(next);

      return { isOk: true as const, value: {} };
    },
  } as unknown as SettingsService;
  const fake = {
    settings,
    savedProviders,
    savedRoutes,
    changeRoutes: (next: RouteSetting[]) => {
      currentRoutes = next;
    },
    refuseRouteSaves: () => {
      isRouteSaveRefused = true;
    },
  };

  return fake;
}

describe("detectModels", () => {
  it("reads the installed models in the order the runtime lists them", async () => {
    const transport = createFakeTransport(() => jsonResponse(200, INSTALLED));

    const expected = { isOk: true, models: ["qwen3.5:4b-q4_K_M", "mimo-v2.6:9b-q4_K_M"] };
    const actual = await detectModels(OLLAMA, transport, new AbortController().signal);

    expect(actual).toEqual(expected);
  });

  it("keeps only the models that chat, and a model whose capabilities cannot be read", async () => {
    const transport = createFakeTransport(() => jsonResponse(200, {}));
    const answers: Record<string, Response> = {
      "qwen3.5:4b-q4_K_M": jsonResponse(200, { capabilities: ["completion", "tools"] }),
      "nomic-embed-text:latest": jsonResponse(200, { capabilities: ["embedding"] }),
      "mimo-v2.6:9b-q4_K_M": jsonResponse(404, { error: "model not found" }),
    };
    const listed = { object: "list", data: Object.keys(answers).map((id) => ({ id })) };
    transport.fetch = async (input, init) => {
      transport.requests.push({ url: String(input), init: init ?? {} });
      const model = init?.body === undefined ? "" : JSON.parse(String(init.body)).model;
      const answer =
        model === "" ? jsonResponse(200, listed) : (answers[model] ?? jsonResponse(404, {}));

      return answer;
    };

    const expectedModels = ["qwen3.5:4b-q4_K_M", "mimo-v2.6:9b-q4_K_M"];
    const expectedShowUrl = "http://127.0.0.1:11434/api/show";
    const actual = await detectModels(OLLAMA, transport, new AbortController().signal);
    const actualShowUrls = new Set(transport.requests.slice(1).map((request) => request.url));

    expect(actual).toEqual({ isOk: true, models: expectedModels });
    expect(actualShowUrls).toEqual(new Set([expectedShowUrl]));
  });

  it("names the fix when every installed model is an embedding model", async () => {
    const listed = { object: "list", data: [{ id: "nomic-embed-text:latest" }] };
    const transport = createFakeTransport(() => jsonResponse(200, {}));
    transport.fetch = async (_input, init) => {
      const answer =
        init?.body === undefined
          ? jsonResponse(200, listed)
          : jsonResponse(200, { capabilities: ["embedding"] });

      return answer;
    };

    const expected = {
      isOk: false,
      reason: "Ollama (local) has no chat model installed, only embedding models",
      fix: "run ollama pull <model>, then click Update models",
    };
    const actual = await detectModels(OLLAMA, transport, new AbortController().signal);

    expect(actual).toEqual(expected);
  });

  it.each([
    [
      "a runtime that is not running",
      failingTransport(),
      "Ollama (local) is not answering at 127.0.0.1:11434",
      "start Ollama (local), then try again",
    ],
    [
      "a runtime with no model",
      createFakeTransport(() => jsonResponse(200, { object: "list", data: [] })),
      "Ollama (local) has no model installed",
      "run ollama pull <model>, then click Update models",
    ],
    [
      "a runtime that refuses the list",
      createFakeTransport(() => jsonResponse(500, {})),
      "Ollama (local) answered 500 at 127.0.0.1:11434",
      "check that it serves an OpenAI-compatible API, then try again",
    ],
  ])("names the fix for %s", async (_, transport, expectedReason, expectedFix) => {
    const actual = await detectModels(OLLAMA, transport, new AbortController().signal);

    expect(actual).toEqual({ isOk: false, reason: expectedReason, fix: expectedFix });
  });
});

describe("activateProvider", () => {
  it("saves the models with the provider on, then adds it to the end of the Any model list", async () => {
    const { settings, savedProviders, savedRoutes } = createFakeSettings([
      { model: "*", chain: [{ provider: "zai" }] },
    ]);

    const actual = await activateProvider({
      settings,
      transport: createFakeTransport(() => jsonResponse(200, INSTALLED)),
      providerId: "ollama",
      signal: new AbortController().signal,
    });

    const expectedProviders = [
      [{ id: "ollama", enabled: true, models: ["qwen3.5:4b-q4_K_M", "mimo-v2.6:9b-q4_K_M"] }],
    ];
    const expectedRoutes = [[{ model: "*", chain: [{ provider: "zai" }, { provider: "ollama" }] }]];

    expect(actual).toEqual({ isOk: true });
    expect(savedProviders).toEqual(expectedProviders);
    expect(savedRoutes).toEqual(expectedRoutes);
  });

  it("saves nothing when the models cannot be read", async () => {
    const { settings, savedProviders, savedRoutes } = createFakeSettings([]);

    const actual = await activateProvider({
      settings,
      transport: failingTransport(),
      providerId: "ollama",
      signal: new AbortController().signal,
    });

    const expectedStatus = 503;

    expect(actual.isOk ? undefined : actual.problem.status).toBe(expectedStatus);
    expect(savedProviders).toEqual([]);
    expect(savedRoutes).toEqual([]);
  });

  it("refuses a provider that uses a key", async () => {
    const { settings } = createFakeSettings([]);

    const actual = await activateProvider({
      settings,
      transport: createFakeTransport(() => jsonResponse(200, INSTALLED)),
      providerId: "zai",
      signal: new AbortController().signal,
    });

    const expectedStatus = 400;

    expect(actual.isOk ? undefined : actual.problem.status).toBe(expectedStatus);
  });

  it("keeps the Any model list as the user left it when Update models runs on an active provider", async () => {
    const { settings, savedRoutes } = createFakeSettings(
      [{ model: "*", chain: [{ provider: "zai" }] }],
      [{ id: "ollama", enabled: true, models: ["old:1b"] }],
    );

    await activateProvider({
      settings,
      transport: createFakeTransport(() => jsonResponse(200, INSTALLED)),
      providerId: "ollama",
      signal: new AbortController().signal,
    });

    expect(savedRoutes).toEqual([]);
  });

  it("adds to the routes as they are once the models are read, so a change saved meanwhile survives", async () => {
    const fake = createFakeSettings([{ model: "*", chain: [{ provider: "zai" }] }]);
    const transport = createFakeTransport(() => {
      fake.changeRoutes([{ model: "*", chain: [{ provider: "google" }] }]);

      return jsonResponse(200, INSTALLED);
    });

    await activateProvider({
      settings: fake.settings,
      transport,
      providerId: "ollama",
      signal: new AbortController().signal,
    });

    const expectedRoutes = [
      [{ model: "*", chain: [{ provider: "google" }, { provider: "ollama" }] }],
    ];

    expect(fake.savedRoutes).toEqual(expectedRoutes);
  });

  it("reports a failure when the Any model list cannot be saved", async () => {
    const fake = createFakeSettings([{ model: "*", chain: [{ provider: "zai" }] }]);
    fake.refuseRouteSaves();

    const actual = await activateProvider({
      settings: fake.settings,
      transport: createFakeTransport(() => jsonResponse(200, INSTALLED)),
      providerId: "ollama",
      signal: new AbortController().signal,
    });

    const expectedStatus = 409;

    expect(actual.isOk ? undefined : actual.problem.status).toBe(expectedStatus);
  });

  it("fills a variable in a custom local provider's base URL before reading its models", async () => {
    const custom = {
      id: "lab-ollama",
      label: "Lab",
      protocol: "openai-chat" as const,
      baseUrl: "http://{LAB_HOST}:11434/v1",
      models: [],
      tier: "free" as const,
    };
    const { settings } = createFakeSettings([], [custom], { LAB_HOST: "10.0.0.5" });
    const transport = createFakeTransport(() => jsonResponse(200, INSTALLED));

    await activateProvider({
      settings,
      transport,
      providerId: "lab-ollama",
      signal: new AbortController().signal,
    });

    const expectedUrl = "http://10.0.0.5:11434/v1/models";

    expect(transport.requests[0]?.url).toBe(expectedUrl);
  });

  it("refuses a base URL that would carry a stored key to another host, before any request", async () => {
    const custom = {
      id: "lab-ollama",
      label: "Lab",
      protocol: "openai-chat" as const,
      baseUrl: "https://other.example/{OPENAI_API_KEY}/v1",
      models: [],
      tier: "free" as const,
    };
    const ring: KeyRing = { values: { OPENAI_API_KEY: "sk-real" }, bindings: {} };
    const { settings } = createFakeSettings([], [custom], ring);
    const transport = createFakeTransport(() => jsonResponse(200, INSTALLED));

    const actual = await activateProvider({
      settings,
      transport,
      providerId: "lab-ollama",
      signal: new AbortController().signal,
    });
    const actualStatus = actual.isOk ? 200 : actual.problem.status;
    const expectedStatus = 400;
    const expectedRequests = 0;

    expect(actualStatus).toBe(expectedStatus);
    expect(transport.requests.length).toBe(expectedRequests);
  });

  it("answers 404 for an id no provider has", async () => {
    const { settings } = createFakeSettings([]);

    const actual = await activateProvider({
      settings,
      transport: createFakeTransport(() => jsonResponse(200, INSTALLED)),
      providerId: "nobody",
      signal: new AbortController().signal,
    });

    const expectedStatus = 404;

    expect(actual.isOk ? undefined : actual.problem.status).toBe(expectedStatus);
  });
});
