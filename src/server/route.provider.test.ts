import { describe, expect, it } from "vitest";
import { keyRingOf } from "./key.fixtures.ts";
import {
  buildProviderRegistry,
  type ProviderRegistry,
  type ProviderSetting,
} from "./provider.registry.ts";
import { findProviderModel, listProviderModels } from "./route.provider.ts";
import type { RouteSetting } from "./route.resolve.ts";

const KEYS = { ZAI_API_KEY: "gsk_example", OPENAI_API_KEY: "sk_example" };
const ALLOWED_OPENAI: ProviderSetting[] = [{ id: "openai", allowPaid: true }];

function registryWith(settings: ProviderSetting[]): ProviderRegistry {
  const registry = buildProviderRegistry(settings);

  if (!registry.isOk) {
    throw new Error("the presets and the test settings must build a registry");
  }

  return registry.value;
}

function anyModel(...providers: string[]): RouteSetting[] {
  const routes = [{ model: "*", chain: providers.map((provider) => ({ provider })) }];

  return routes;
}

describe("listProviderModels", () => {
  it.each([
    [
      "paid last",
      ["zai", "openai"],
      ["zai/glm-4.7-flash", "zai/glm-4.5-flash", "openai/gpt-6.2-sol", "openai/gpt-6.2-astra"],
    ],
    [
      "paid first",
      ["openai", "zai"],
      ["openai/gpt-6.2-sol", "openai/gpt-6.2-astra", "zai/glm-4.7-flash", "zai/glm-4.5-flash"],
    ],
  ])("follows the Any model list with %s", (_, queue, expectedIds) => {
    const actual = listProviderModels({
      routes: anyModel(...queue),
      registry: registryWith(ALLOWED_OPENAI),
      keys: keyRingOf(KEYS),
    });
    const actualIds = actual.map((providerModel) => providerModel.id);

    expect(actualIds).toEqual(expectedIds);
  });

  it("puts a ready provider outside the Any model list after the queued ones", () => {
    const expectedIds = [
      "openai/gpt-6.2-sol",
      "openai/gpt-6.2-astra",
      "zai/glm-4.7-flash",
      "zai/glm-4.5-flash",
    ];
    const actual = listProviderModels({
      routes: anyModel("openai"),
      registry: registryWith(ALLOWED_OPENAI),
      keys: keyRingOf(KEYS),
    });
    const actualIds = actual.map((providerModel) => providerModel.id);

    expect(actualIds).toEqual(expectedIds);
  });

  it("leaves out a paid provider whose settings do not set allowPaid, even with its key", () => {
    const expectedIds = ["zai/glm-4.7-flash", "zai/glm-4.5-flash"];
    const actual = listProviderModels({
      routes: anyModel("openai", "zai"),
      registry: registryWith([]),
      keys: keyRingOf(KEYS),
    });
    const actualIds = actual.map((providerModel) => providerModel.id);

    expect(actualIds).toEqual(expectedIds);
  });
});

describe("findProviderModel", () => {
  it("finds a paid model by its provider and model name", () => {
    const expected = { provider: "openai", model: "gpt-6.2-astra" };
    const found = findProviderModel(
      { routes: [], registry: registryWith(ALLOWED_OPENAI), keys: keyRingOf(KEYS) },
      "openai/gpt-6.2-astra",
    );
    const actual = { provider: found?.provider.id, model: found?.model };

    expect(actual).toEqual(expected);
  });
});
