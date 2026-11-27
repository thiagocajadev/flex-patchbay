import { type Provider, type ProviderRegistry, resolveConnection } from "./provider.registry.ts";

type FreeModel = { id: string; provider: Provider; model: string };

const FREE_MODEL_SEPARATOR = "/";

// why: a free model is offered only while its provider can answer, so the list follows the keys saved (feat SPEC, model names in the pickers)
function listFreeModels(
  registry: ProviderRegistry,
  keys: Readonly<Record<string, string>>,
): FreeModel[] {
  const freeModels = [...registry.values()]
    .filter((provider) => provider.tier === "free" && resolveConnection(provider, keys).isOk)
    .flatMap((provider) =>
      provider.models.map((model) => ({
        id: `${provider.id}${FREE_MODEL_SEPARATOR}${model}`,
        provider,
        model,
      })),
    );

  return freeModels;
}

function findFreeModel(
  registry: ProviderRegistry,
  keys: Readonly<Record<string, string>>,
  requestedModel: string,
): FreeModel | undefined {
  const found = listFreeModels(registry, keys).find((candidate) => candidate.id === requestedModel);

  return found;
}

export type { FreeModel };
export { findFreeModel, listFreeModels };
