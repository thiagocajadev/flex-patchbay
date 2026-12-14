import type { KeyRing } from "./key.binding.ts";
import { type Provider, type ProviderRegistry, resolveConnection } from "./provider.registry.ts";
import type { RouteSetting } from "./route.resolve.ts";

type ProviderModel = { id: string; provider: Provider; model: string };

type ProviderModelSource = {
  routes: readonly RouteSetting[];
  registry: ProviderRegistry;
  keys: KeyRing;
};

const PROVIDER_MODEL_SEPARATOR = "/";
const ANY_MODEL_ROUTE = "*";

// why: a model is offered only while its provider can answer, and a paid one only once allowPaid opts in, so a picked name never falls through to another provider unseen (feat SPEC, every model in the pickers)
function listProviderModels(source: ProviderModelSource): ProviderModel[] {
  const answering = [...source.registry.values()].filter(
    (provider) =>
      resolveConnection(provider, source.keys).isOk &&
      (provider.tier === "free" || provider.allowPaid === true),
  );
  const providerModels = orderByAnyModel(answering, source.routes).flatMap((provider) =>
    provider.models.map((model) => ({
      id: `${provider.id}${PROVIDER_MODEL_SEPARATOR}${model}`,
      provider,
      model,
    })),
  );

  return providerModels;
}

// why: the Any model list is the queue the user ordered, paid first or last, so the pickers follow it; providers outside it keep the registry order
function orderByAnyModel(
  providers: readonly Provider[],
  routes: readonly RouteSetting[],
): Provider[] {
  const queue = routes.find((route) => route.model === ANY_MODEL_ROUTE)?.chain ?? [];
  const queuedIds = queue.map((entry) => entry.provider);
  const rankOf = (provider: Provider): number => {
    const position = queuedIds.indexOf(provider.id);
    const rank = position === -1 ? queuedIds.length : position;

    return rank;
  };
  const ordered = [...providers].sort((first, second) => rankOf(first) - rankOf(second));

  return ordered;
}

function findProviderModel(
  source: ProviderModelSource,
  requestedModel: string,
): ProviderModel | undefined {
  const found = listProviderModels(source).find((candidate) => candidate.id === requestedModel);

  return found;
}

export type { ProviderModel, ProviderModelSource };
export { findProviderModel, listProviderModels };
