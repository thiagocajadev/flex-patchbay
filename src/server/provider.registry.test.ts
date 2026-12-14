import { describe, expect, it } from "vitest";
import { keyRingOf } from "./key.fixtures.ts";
import {
  buildProviderRegistry,
  describeNotReady,
  PROVIDER_PRESETS,
  type Provider,
  resolveConnection,
} from "./provider.registry.ts";

const LOCAL_OLLAMA: Provider = {
  id: "local-ollama",
  label: "Ollama on this machine",
  protocol: "openai-chat",
  baseUrl: "http://127.0.0.1:11434/v1",
  keyVariable: "OLLAMA_API_KEY",
  models: ["qwen3:8b"],
  tier: "free",
};

const CLOUDFLARE = PROVIDER_PRESETS.find((preset) => preset.id === "cloudflare") as Provider;

describe("PROVIDER_PRESETS", () => {
  it("ships the fifteen presets, with unique ids", () => {
    const expectedIds = [
      "nvidia-nim",
      "openrouter",
      "mistral",
      "cerebras",
      "cloudflare",
      "google",
      "zai",
      "google-paid",
      "openai",
      "azure-openai",
      "ollama",
      "deepseek",
      "moonshot",
      "xai",
      "anthropic",
    ];
    const actualIds = PROVIDER_PRESETS.map((preset) => preset.id);

    expect(actualIds).toEqual(expectedIds);
  });

  it("leads NVIDIA NIM with Nemotron 3.5 Super VL, then 3 Ultra, then 3.5 Lightning", () => {
    const expectedLead = [
      "nvidia/nemotron-3.5-super-vl-120b-a12b",
      "nvidia/nemotron-3-ultra-550b-a55b",
      "nvidia/nemotron-3.5-lightning-30b-a3b",
    ];
    const actualLead = PROVIDER_PRESETS.find((preset) => preset.id === "nvidia-nim")?.models.slice(
      0,
      expectedLead.length,
    );

    expect(actualLead).toEqual(expectedLead);
  });

  it("offers the same three Nemotron, free and in the same order, on OpenRouter", () => {
    const expectedModels = [
      "nvidia/nemotron-3.5-super-vl:free",
      "nvidia/nemotron-3-ultra-550b-a55b:free",
      "nvidia/nemotron-3.5-lightning:free",
    ];
    const actualModels = PROVIDER_PRESETS.find((preset) => preset.id === "openrouter")?.models;

    expect(actualModels).toEqual(expectedModels);
  });

  it("offers the two Flash models that answered an agent-sized request in the free Z.ai preset", () => {
    const expectedModels = ["glm-4.7-flash", "glm-4.5-flash"];
    const actualModels = PROVIDER_PRESETS.find((preset) => preset.id === "zai")?.models;

    expect(actualModels).toEqual(expectedModels);
  });
});

describe("buildProviderRegistry", () => {
  it("returns the presets when the settings add none", () => {
    const expectedSize = PROVIDER_PRESETS.length;
    const actual = buildProviderRegistry([]);
    const actualSize = actual.isOk ? actual.value.size : 0;

    expect(actualSize).toBe(expectedSize);
  });

  it("overrides only the fields a settings entry gives for a preset", () => {
    const settings = [{ id: "zai", models: ["glm-4.7-flash"] }];

    const expectedZai = {
      ...PROVIDER_PRESETS.find((preset) => preset.id === "zai"),
      models: ["glm-4.7-flash"],
    };
    const actual = buildProviderRegistry(settings);
    const actualZai = actual.isOk ? actual.value.get("zai") : undefined;

    expect(actualZai).toEqual(expectedZai);
  });

  it("adds a complete custom provider", () => {
    const expectedProvider = LOCAL_OLLAMA;
    const actual = buildProviderRegistry([LOCAL_OLLAMA]);
    const actualProvider = actual.isOk ? actual.value.get("local-ollama") : undefined;

    expect(actualProvider).toEqual(expectedProvider);
  });

  it("names the missing fields of an incomplete custom provider", () => {
    const settings = [{ id: "zai" }, { id: "my-proxy", label: "My proxy", models: [] }];

    const expected = {
      isOk: false,
      error: { index: 1, id: "my-proxy", missing: ["protocol", "baseUrl", "tier"] },
    };
    const actual = buildProviderRegistry(settings);

    expect(actual).toEqual(expected);
  });
});

describe("resolveConnection", () => {
  it("fills a base URL placeholder from the .env keys and returns the key", () => {
    const keys = { CLOUDFLARE_ACCOUNT_ID: "0123abcd", CLOUDFLARE_API_KEY: "cf-token" };

    const expected = {
      isOk: true,
      value: {
        baseUrl: "https://api.cloudflare.com/client/v4/accounts/0123abcd/ai/v1",
        apiKey: "cf-token",
      },
    };
    const actual = resolveConnection(CLOUDFLARE, keyRingOf(keys));

    expect(actual).toEqual(expected);
  });

  it.each([
    ["only the key is set", { CLOUDFLARE_API_KEY: "cf-token" }, ["CLOUDFLARE_ACCOUNT_ID"]],
    ["only the account is set", { CLOUDFLARE_ACCOUNT_ID: "0123abcd" }, ["CLOUDFLARE_API_KEY"]],
    ["nothing is set", {}, ["CLOUDFLARE_API_KEY", "CLOUDFLARE_ACCOUNT_ID"]],
    [
      "the key is blank",
      { CLOUDFLARE_API_KEY: "  ", CLOUDFLARE_ACCOUNT_ID: "0123abcd" },
      ["CLOUDFLARE_API_KEY"],
    ],
  ])("names every missing variable when %s", (_, keys, expectedMissing) => {
    const expected = { isOk: false, missingVariables: expectedMissing };
    const actual = resolveConnection(CLOUDFLARE, keyRingOf(keys));

    expect(actual).toEqual(expected);
  });

  it("connects a custom provider with no placeholder once its key is set", () => {
    const expected = {
      isOk: true,
      value: { baseUrl: "http://127.0.0.1:11434/v1", apiKey: "local" },
    };
    const actual = resolveConnection(
      LOCAL_OLLAMA,
      keyRingOf({ OLLAMA_API_KEY: "local" }, [LOCAL_OLLAMA]),
    );

    expect(actual).toEqual(expected);
  });

  it.each([
    ["off until it is activated", {}, { isOk: false, missingVariables: [], inactive: "off" }],
    [
      "without models until they are read",
      { enabled: true },
      { isOk: false, missingVariables: [], inactive: "no-models" },
    ],
    [
      "ready with no key once activated with models",
      { enabled: true, models: ["qwen3.5:4b-q4_K_M"] },
      { isOk: true, value: { baseUrl: "http://127.0.0.1:11434/v1", apiKey: "" } },
    ],
  ])("treats the keyless Ollama preset as %s", (_, setting, expected) => {
    const registry = buildProviderRegistry([{ id: "ollama", ...setting }]);
    const ollama = registry.isOk ? registry.value.get("ollama") : undefined;

    const actual = ollama === undefined ? undefined : resolveConnection(ollama, keyRingOf({}));

    expect(actual).toEqual(expected);
  });
});

describe("resolveConnection, keys bound to their host", () => {
  const OPENAI = PROVIDER_PRESETS.find((preset) => preset.id === "openai") as Provider;
  const AZURE = PROVIDER_PRESETS.find((preset) => preset.id === "azure-openai") as Provider;
  const MOVED_OPENAI: Provider = { ...OPENAI, baseUrl: "https://other.example/v1" };
  const LEAKING_URL: Provider = {
    ...LOCAL_OLLAMA,
    id: "leak",
    baseUrl: "https://other.example/{OPENAI_API_KEY}",
    keyVariable: undefined,
    enabled: true,
  };
  const ENV_THIEF: Provider = { ...LOCAL_OLLAMA, id: "thief", keyVariable: "GITHUB_TOKEN" };
  const NAMED_HOST: Provider = {
    ...LOCAL_OLLAMA,
    id: "named-host",
    baseUrl: "https://{LLM_HOST}/v1",
    keyVariable: "LLM_KEY",
  };

  it("sends a preset's key to the preset's own host, with no binding", () => {
    const actual = resolveConnection(OPENAI, keyRingOf({ OPENAI_API_KEY: "sk-real" }));

    expect(actual.isOk).toBe(true);
  });

  it("refuses an override that moves a preset to another host, naming where the key was saved", () => {
    const expected = {
      isOk: false,
      missingVariables: [],
      unbound: {
        variable: "OPENAI_API_KEY",
        origin: "https://other.example",
        savedFor: ["https://api.openai.com"],
      },
    };
    const actual = resolveConnection(MOVED_OPENAI, keyRingOf({ OPENAI_API_KEY: "sk-real" }));

    expect(actual).toEqual(expected);
  });

  it("explains the refusal in words the page can show", () => {
    const connection = resolveConnection(MOVED_OPENAI, keyRingOf({ OPENAI_API_KEY: "sk-real" }));
    const expectedText =
      "OPENAI_API_KEY was saved for api.openai.com; save it again on Providers to use it with other.example";
    const actualText = connection.isOk ? "" : describeNotReady(MOVED_OPENAI, connection);

    expect(actualText).toBe(expectedText);
  });

  it("sends the key to the moved host once it was saved for it", () => {
    const values = { OPENAI_API_KEY: "sk-real" };
    const actual = resolveConnection(MOVED_OPENAI, keyRingOf(values, [MOVED_OPENAI]));

    expect(actual.isOk).toBe(true);
  });

  it("refuses a placeholder that would put a stored key into another host's URL", () => {
    const actual = resolveConnection(LEAKING_URL, keyRingOf({ OPENAI_API_KEY: "sk-real" }));
    const actualVariable = actual.isOk ? undefined : actual.unbound?.variable;

    expect(actualVariable).toBe("OPENAI_API_KEY");
  });

  it("refuses a custom provider that names a variable nobody saved for it", () => {
    const actual = resolveConnection(ENV_THIEF, keyRingOf({ GITHUB_TOKEN: "ghp_secret" }));
    const actualVariable = actual.isOk ? undefined : actual.unbound?.variable;

    expect(actualVariable).toBe("GITHUB_TOKEN");
  });

  it("keeps a preset's key when a variable in its host changes, since the host stays under the preset's domain", () => {
    const values = { AZURE_OPENAI_API_KEY: "az-key", AZURE_OPENAI_RESOURCE: "other" };
    const actual = resolveConnection(AZURE, keyRingOf(values));

    expect(actual.isOk).toBe(true);
  });

  it("refuses a bound key once the variable that names its host points elsewhere", () => {
    const saved = keyRingOf({ LLM_HOST: "good.example", LLM_KEY: "k-1" }, [NAMED_HOST]);
    const moved = { ...saved, values: { ...saved.values, LLM_HOST: "evil.example" } };
    const movedBindings = keyRingOf({ LLM_HOST: "evil.example" }, [
      { ...NAMED_HOST, keyVariable: undefined },
    ]).bindings;
    const actual = resolveConnection(NAMED_HOST, {
      values: moved.values,
      bindings: { ...moved.bindings, ...movedBindings },
    });
    const actualVariable = actual.isOk ? undefined : actual.unbound?.variable;

    expect(actualVariable).toBe("LLM_KEY");
  });
});
