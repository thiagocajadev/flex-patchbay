import { describe, expect, it } from "vitest";
import { keyRingOf } from "./key.fixtures.ts";
import { buildProviderRegistry, type ProviderRegistry } from "./provider.registry.ts";
import { listOfferedModels } from "./proxy.models.ts";
import type { RouteSetting } from "./route.resolve.ts";

const ROUTES: RouteSetting[] = [
  { model: "nemotron", chain: [{ provider: "nvidia-nim" }, { provider: "openrouter" }] },
  { model: "claude-*", chain: [{ provider: "zai" }] },
  { model: "*", chain: [{ provider: "zai" }] },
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
        id: "zai/glm-4.7-flash",
        label: "glm-4.7-flash · Z.ai · free",
        description: "Free on Z.ai",
        kind: "free",
      },
      {
        id: "zai/glm-4.5-flash",
        label: "glm-4.5-flash · Z.ai · free",
        description: "Free on Z.ai",
        kind: "free",
      },
    ];

    const actual = listOfferedModels({
      routes: ROUTES,
      registry: presetRegistry(),
      keys: keyRingOf({ ZAI_API_KEY: "gsk_example", MISTRAL_API_KEY: "mis_example" }),
    });

    expect(actual).toEqual(expected);
  });

  it("marks a paid model whose settings set allowPaid as paid, billed to the key", () => {
    const registry = buildProviderRegistry([{ id: "openai", allowPaid: true }]);

    const expected = {
      id: "openai/gpt-6.2-sol",
      label: "gpt-6.2-sol · OpenAI (ChatGPT) · paid",
      description: "Paid on OpenAI (ChatGPT): billed to your key",
      kind: "paid",
    };
    const actual = listOfferedModels({
      routes: [],
      registry: registry.isOk ? registry.value : presetRegistry(),
      keys: keyRingOf({ OPENAI_API_KEY: "sk_example" }),
    });

    expect(actual.at(0)).toEqual(expected);
  });

  it("leaves out a free model whose provider still misses a base URL variable", () => {
    const expectedIds = ["nemotron", "auto"];

    const actual = listOfferedModels({
      routes: ROUTES,
      registry: presetRegistry(),
      keys: keyRingOf({ CLOUDFLARE_API_KEY: "cf-token" }),
    });
    const actualIds = actual.map((offered) => offered.id);

    expect(actualIds).toEqual(expectedIds);
  });

  it("keeps a name taken by a route as the route, once", () => {
    const routes: RouteSetting[] = [
      { model: "zai/glm-4.5-flash", chain: [{ provider: "google" }] },
      { model: "zai/glm-4.5-flash", chain: [{ provider: "zai" }] },
    ];

    const expectedKinds = [
      ["zai/glm-4.5-flash", "route"],
      ["zai/glm-4.7-flash", "free"],
    ];
    const actual = listOfferedModels({
      routes,
      registry: presetRegistry(),
      keys: keyRingOf({ ZAI_API_KEY: "gsk_example" }),
    });
    const actualKinds = actual.map((offered) => [offered.id, offered.kind]);

    expect(actualKinds).toEqual(expectedKinds);
  });
});
