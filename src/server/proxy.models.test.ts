import { describe, expect, it } from "vitest";
import { buildProviderRegistry, type ProviderRegistry } from "./provider.registry.ts";
import { listOfferedModels } from "./proxy.models.ts";
import type { RouteSetting } from "./route.resolve.ts";

const ROUTES: RouteSetting[] = [
  { model: "nemotron", chain: [{ provider: "nvidia-nim" }, { provider: "openrouter" }] },
  { model: "claude-*", chain: [{ provider: "groq" }] },
  { model: "*", chain: [{ provider: "groq" }] },
];

function presetRegistry(): ProviderRegistry {
  const registry = buildProviderRegistry([]);

  if (!registry.isOk) {
    throw new Error("the presets alone must build a registry");
  }

  return registry.value;
}

describe("listOfferedModels", () => {
  it("offers the routes, auto, then each model of a free provider with a key", () => {
    const expected = [
      {
        id: "nemotron",
        label: "nemotron",
        description: "Route: nvidia-nim → openrouter",
        kind: "route",
      },
      { id: "auto", label: "auto", description: "The Any model list, in order", kind: "auto" },
      {
        id: "groq/openai/gpt-oss-120b",
        label: "openai/gpt-oss-120b · Groq",
        description: "Free on Groq",
        kind: "free",
      },
      {
        id: "groq/openai/gpt-oss-20b",
        label: "openai/gpt-oss-20b · Groq",
        description: "Free on Groq",
        kind: "free",
      },
    ];

    const actual = listOfferedModels({
      routes: ROUTES,
      registry: presetRegistry(),
      keys: { GROQ_API_KEY: "gsk_example", MISTRAL_API_KEY: "mis_example" },
    });

    expect(actual).toEqual(expected);
  });

  it("leaves out a free model whose provider still misses a base URL variable", () => {
    const expectedIds = ["nemotron", "auto"];

    const actual = listOfferedModels({
      routes: ROUTES,
      registry: presetRegistry(),
      keys: { CLOUDFLARE_API_KEY: "cf-token" },
    });
    const actualIds = actual.map((offered) => offered.id);

    expect(actualIds).toEqual(expectedIds);
  });

  it("keeps a name taken by a route as the route, once", () => {
    const routes: RouteSetting[] = [
      { model: "groq/openai/gpt-oss-20b", chain: [{ provider: "google" }] },
      { model: "groq/openai/gpt-oss-20b", chain: [{ provider: "groq" }] },
    ];

    const expectedKinds = [
      ["groq/openai/gpt-oss-20b", "route"],
      ["groq/openai/gpt-oss-120b", "free"],
    ];
    const actual = listOfferedModels({
      routes,
      registry: presetRegistry(),
      keys: { GROQ_API_KEY: "gsk_example" },
    });
    const actualKinds = actual.map((offered) => [offered.id, offered.kind]);

    expect(actualKinds).toEqual(expectedKinds);
  });
});
