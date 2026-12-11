import { describe, expect, it } from "vitest";
import {
  buildProviderRegistry,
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
    const actual = resolveConnection(CLOUDFLARE, keys);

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
    const actual = resolveConnection(CLOUDFLARE, keys);

    expect(actual).toEqual(expected);
  });

  it("connects a custom provider with no placeholder once its key is set", () => {
    const expected = {
      isOk: true,
      value: { baseUrl: "http://127.0.0.1:11434/v1", apiKey: "local" },
    };
    const actual = resolveConnection(LOCAL_OLLAMA, { OLLAMA_API_KEY: "local" });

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

    const actual = ollama === undefined ? undefined : resolveConnection(ollama, {});

    expect(actual).toEqual(expected);
  });
});
