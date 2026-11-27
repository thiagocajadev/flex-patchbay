import { describe, expect, it } from "vitest";
import { createCooldownTracker } from "./fallback.policy.ts";
import { buildProviderRegistry, type ProviderRegistry } from "./provider.registry.ts";
import { type RouteSetting, resolveRoute } from "./route.resolve.ts";

const NOW = Date.parse("2026-11-21T12:00:00Z");
const KEYS = { GROQ_API_KEY: "gsk_example", GEMINI_API_KEY: "gem_example" };

const ROUTES: RouteSetting[] = [
  {
    model: "claude-sonnet-5-5",
    chain: [
      { provider: "nvidia-nim", model: "nvidia/nemotron-3-ultra-550b-a55b" },
      { provider: "groq", model: "openai/gpt-oss-120b" },
      { provider: "google", model: "gemini-3.8-flash" },
    ],
  },
  { model: "claude-*", chain: [{ provider: "google", model: "gemini-3.6-flash" }] },
  { model: "claude-haiku-*", chain: [{ provider: "groq", model: "llama-3.1-8b-instant" }] },
  { model: "*", chain: [{ provider: "groq", model: "openai/gpt-oss-20b" }] },
];

function presetRegistry(): ProviderRegistry {
  const registry = buildProviderRegistry([]);

  if (!registry.isOk) {
    throw new Error("the presets alone must build a registry");
  }

  return registry.value;
}

function resolveFor(requestedModel: string, cooldowns = createCooldownTracker(() => NOW)) {
  const resolved = resolveRoute({
    requestedModel,
    routes: ROUTES,
    registry: presetRegistry(),
    keys: KEYS,
    cooldowns,
  });

  return resolved;
}

describe("resolveRoute", () => {
  it("names the base URL variable a provider still needs when its key is set", () => {
    const expectedFix = "in .env, set CLOUDFLARE_ACCOUNT_ID for cloudflare";
    const actual = resolveRoute({
      requestedModel: "gpt-6",
      routes: [
        { model: "*", chain: [{ provider: "cloudflare", model: "@cf/zai-org/glm-4.7-flash" }] },
      ],
      registry: presetRegistry(),
      keys: { CLOUDFLARE_API_KEY: "cf-token" },
      cooldowns: createCooldownTracker(() => NOW),
    });
    const actualFix = actual.isOk ? undefined : actual.error.fix;

    expect(actualFix).toBe(expectedFix);
  });

  it("returns the exact route's chain in order, skipping providers without a key", () => {
    const expected = {
      isOk: true,
      value: [
        {
          provider: "groq",
          model: "openai/gpt-oss-120b",
          protocol: "openai-chat",
          baseUrl: "https://api.groq.com/openai/v1",
          apiKey: "gsk_example",
          tier: "free",
        },
        {
          provider: "google",
          model: "gemini-3.8-flash",
          protocol: "openai-chat",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          apiKey: "gem_example",
          tier: "free",
        },
      ],
    };
    const actual = resolveFor("claude-sonnet-5-5");

    expect(actual).toEqual(expected);
  });

  it.each([
    ["claude-haiku-5-5", "llama-3.1-8b-instant"],
    ["claude-opus-5-5", "gemini-3.6-flash"],
    ["gpt-6", "openai/gpt-oss-20b"],
  ])("routes %s to the most specific pattern, so it answers with %s", (requested, model) => {
    const expectedModel = model;
    const actual = resolveFor(requested);
    const actualModel = actual.isOk ? actual.value[0]?.model : undefined;

    expect(actualModel).toBe(expectedModel);
  });

  it("skips an entry in cooldown and returns it once the cooldown ends", () => {
    let now = NOW;
    const cooldowns = createCooldownTracker(() => now);

    cooldowns.coolDown(
      { provider: "groq", model: "openai/gpt-oss-120b" },
      { scope: "entry", durationMs: 60_000 },
    );

    const expectedWhileCooling = ["gemini-3.8-flash"];
    const expectedAfterwards = ["openai/gpt-oss-120b", "gemini-3.8-flash"];
    const whileCooling = resolveFor("claude-sonnet-5-5", cooldowns);
    const actualWhileCooling = whileCooling.isOk
      ? whileCooling.value.map((entry) => entry.model)
      : [];

    now += 60_000;

    const afterwards = resolveFor("claude-sonnet-5-5", cooldowns);
    const actualAfterwards = afterwards.isOk ? afterwards.value.map((entry) => entry.model) : [];

    expect(actualWhileCooling).toEqual(expectedWhileCooling);
    expect(actualAfterwards).toEqual(expectedAfterwards);
  });

  it("fails at once, naming each entry and when it frees, when every entry is cooling down", () => {
    const cooldowns = createCooldownTracker(() => NOW);

    cooldowns.coolDown(
      { provider: "groq", model: "any" },
      { scope: "provider", durationMs: 300_000 },
    );
    cooldowns.coolDown(
      { provider: "google", model: "gemini-3.8-flash" },
      { scope: "entry", durationMs: 30_000 },
    );

    const expectedCooling = [
      { provider: "groq", model: "openai/gpt-oss-120b", endsAt: NOW + 300_000 },
      { provider: "google", model: "gemini-3.8-flash", endsAt: NOW + 30_000 },
    ];
    const expectedReason =
      'every provider of the route "claude-sonnet-5-5" is cooling down: groq openai/gpt-oss-120b until 2026-11-21T12:05:00.000Z, google gemini-3.8-flash until 2026-11-21T12:00:30.000Z';
    const actual = resolveFor("claude-sonnet-5-5", cooldowns);
    const actualCooling = actual.isOk ? undefined : actual.error.coolingEntries;
    const actualReason = actual.isOk ? undefined : actual.error.reason;

    expect(actualCooling).toEqual(expectedCooling);
    expect(actualReason).toBe(expectedReason);
  });

  it("returns an error naming the model when no route matches and there is no catch-all", () => {
    const expected = {
      isOk: false,
      error: {
        kind: "no_route",
        reason: 'no route matches the model "gpt-6"',
        fix: 'add a route for "gpt-6", or a catch-all route with the model "*"',
      },
    };
    const actual = resolveRoute({
      requestedModel: "gpt-6",
      routes: ROUTES.filter((route) => route.model !== "*"),
      registry: presetRegistry(),
      keys: KEYS,
      cooldowns: createCooldownTracker(() => NOW),
    });

    expect(actual).toEqual(expected);
  });

  it("returns an error naming the keys to set when no provider of the route has one", () => {
    const expected = {
      isOk: false,
      error: {
        kind: "not_set_up",
        reason:
          'no provider of the route "claude-sonnet-5-5" is set up in .env, so the model "claude-sonnet-5-5" has no answer',
        fix: "in .env, set NVIDIA_API_KEY for nvidia-nim, or GROQ_API_KEY for groq, or GEMINI_API_KEY for google",
      },
    };
    const actual = resolveRoute({
      requestedModel: "claude-sonnet-5-5",
      routes: ROUTES,
      registry: presetRegistry(),
      keys: {},
      cooldowns: createCooldownTracker(() => NOW),
    });

    expect(actual).toEqual(expected);
  });

  it("expands an entry without a model into the provider's preset models, best first, once each", () => {
    const routes: RouteSetting[] = [
      {
        model: "*",
        chain: [
          { provider: "groq", model: "openai/gpt-oss-20b" },
          { provider: "groq" },
          { provider: "google" },
        ],
      },
    ];

    const expectedEntries = [
      "groq/openai/gpt-oss-20b",
      "groq/openai/gpt-oss-120b",
      "google/gemini-3.8-flash",
      "google/gemini-3.6-flash",
      "google/gemini-3.5-flash-lite",
      "google/gemini-4-hydrogen",
    ];
    const resolved = resolveRoute({
      requestedModel: "auto",
      routes,
      registry: presetRegistry(),
      keys: KEYS,
      cooldowns: createCooldownTracker(() => NOW),
    });
    const actualEntries = resolved.isOk
      ? resolved.value.map((entry) => `${entry.provider}/${entry.model}`)
      : [];

    expect(actualEntries).toEqual(expectedEntries);
  });

  it("answers a free model id with that provider and model first, then the catch-all chain", () => {
    const expectedEntries = ["google/gemini-3.5-flash-lite", "groq/openai/gpt-oss-20b"];
    const resolved = resolveFor("google/gemini-3.5-flash-lite");
    const actualEntries = resolved.isOk
      ? resolved.value.map((entry) => `${entry.provider}/${entry.model}`)
      : [];

    expect(actualEntries).toEqual(expectedEntries);
  });

  it("keeps a route named like a free model ahead of the free model", () => {
    const routes: RouteSetting[] = [
      {
        model: "google/gemini-3.8-flash",
        chain: [{ provider: "groq", model: "openai/gpt-oss-120b" }],
      },
    ];

    const expectedModel = "openai/gpt-oss-120b";
    const resolved = resolveRoute({
      requestedModel: "google/gemini-3.8-flash",
      routes,
      registry: presetRegistry(),
      keys: KEYS,
      cooldowns: createCooldownTracker(() => NOW),
    });
    const actualModel = resolved.isOk ? resolved.value[0]?.model : undefined;

    expect(actualModel).toBe(expectedModel);
  });

  it.each([
    ["a provider without a key", "nvidia-nim/nvidia/nemotron-3-ultra-550b-a55b", {}],
    ["a paid provider", "mistral/mistral-large-4", { MISTRAL_API_KEY: "mis_example" }],
    ["a model the provider does not list", "groq/llama-9", {}],
  ])("sends %s to the patterns as before, never to that model", (_, requested, extraKeys) => {
    const expectedEntries = ["groq/openai/gpt-oss-20b"];
    const resolved = resolveRoute({
      requestedModel: requested,
      routes: ROUTES,
      registry: presetRegistry(),
      keys: { ...KEYS, ...extraKeys },
      cooldowns: createCooldownTracker(() => NOW),
    });
    const actualEntries = resolved.isOk
      ? resolved.value.map((entry) => `${entry.provider}/${entry.model}`)
      : [];

    expect(actualEntries).toEqual(expectedEntries);
  });
});
