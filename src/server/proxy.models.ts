import type { KeyRing } from "./key.binding.ts";
import { buildProviderRegistry, type ProviderRegistry } from "./provider.registry.ts";
import { listProviderModels, type ProviderModel } from "./route.provider.ts";
import type { RouteSetting } from "./route.resolve.ts";
import type { LoadedSettings, SettingsResult } from "./settings.contract.ts";

type OfferedModelKind = "route" | "auto" | "free" | "paid";

type OfferedModel = { id: string; label: string; description: string; kind: OfferedModelKind };

type ModelOffer = {
  routes: readonly RouteSetting[];
  registry: ProviderRegistry;
  keys: KeyRing;
};

type ListedModel = {
  id: string;
  object: "model";
  type: "model";
  display_name: string;
  created: number;
  created_at: string;
  owned_by: string;
};

type ModelList = {
  object: "list";
  data: ListedModel[];
  has_more: false;
  first_id: string | null;
  last_id: string | null;
};

const OWNER = "flex-patchbay";
const WILDCARD_SUFFIX = "*";
const CATCH_ALL = "*";
// why: Codex and Hermes must ask for one model name, and any name reaches the catch-all route (Routes screen SPEC)
const AUTO_MODEL = "auto";
const AUTO_DESCRIPTION = "The Any model list, in order";
const CHAIN_ARROW = " → ";
const MILLISECONDS_PER_SECOND = 1000;

// why: one body that both the Anthropic and the OpenAI model-list parsers accept (Epic 5 SPEC)
function buildModelList(offer: ModelOffer, now: number): ModelList {
  const createdAt = new Date(now).toISOString();
  const created = Math.floor(now / MILLISECONDS_PER_SECOND);
  const models = listOfferedModels(offer).map<ListedModel>((offered) => ({
    id: offered.id,
    object: "model",
    type: "model",
    display_name: offered.label,
    created,
    created_at: createdAt,
    owned_by: OWNER,
  }));
  const list: ModelList = {
    object: "list",
    data: models,
    has_more: false,
    first_id: models.at(0)?.id ?? null,
    last_id: models.at(-1)?.id ?? null,
  };

  return list;
}

// why: the harness pickers show the routes first, then each provider model that can answer, in the Any model order; a name taken by a route stays the route's
function listOfferedModels(offer: ModelOffer): OfferedModel[] {
  const routeModels = listRouteModels(offer.routes);
  const taken = new Set(routeModels.map((offered) => offered.id));
  const providerModels = listProviderModels(offer)
    .filter((providerModel) => !taken.has(providerModel.id))
    .map(describeProviderModel);
  const offered = [...routeModels, ...providerModels];

  return offered;
}

// why: the tier rides in the label because a picker shows the label first, so who picks a paid model sees that it bills their key
function describeProviderModel(providerModel: ProviderModel): OfferedModel {
  const { provider, model } = providerModel;
  const description =
    provider.tier === "paid"
      ? `Paid on ${provider.label}: billed to your key`
      : `Free on ${provider.label}`;
  const offered: OfferedModel = {
    id: providerModel.id,
    label: `${model} · ${provider.label} · ${provider.tier}`,
    description,
    kind: provider.tier,
  };

  return offered;
}

function listRouteModels(routes: readonly RouteSetting[]): OfferedModel[] {
  const named = routes
    .filter((route) => !route.model.endsWith(WILDCARD_SUFFIX))
    .filter((route, index, all) => all.findIndex((other) => other.model === route.model) === index)
    .map<OfferedModel>((route) => ({
      id: route.model,
      label: route.model,
      description: describeChain(route),
      kind: "route",
    }));
  const needsAuto =
    routes.some((route) => route.model === CATCH_ALL) &&
    !named.some((offered) => offered.id === AUTO_MODEL);
  const autoModels: OfferedModel[] = needsAuto
    ? [{ id: AUTO_MODEL, label: AUTO_MODEL, description: AUTO_DESCRIPTION, kind: "auto" }]
    : [];
  const routeModels = [...named, ...autoModels];

  return routeModels;
}

function describeChain(route: RouteSetting): string {
  const providers = [...new Set(route.chain.map((entry) => entry.provider))];
  const described = `Route: ${providers.join(CHAIN_ARROW)}`;

  return described;
}

// why: the harness screen and Connect read the same list the proxy serves; settings that do not load offer nothing, and the card still shows its address and token state
async function loadOfferedModels(
  loadSettings: () => Promise<SettingsResult<LoadedSettings>>,
): Promise<OfferedModel[]> {
  const loaded = await loadSettings();

  if (!loaded.isOk) {
    return [];
  }

  const registry = buildProviderRegistry(loaded.value.settings.providers);
  const offered = registry.isOk
    ? listOfferedModels({
        routes: loaded.value.settings.routes,
        registry: registry.value,
        keys: loaded.value.keys,
      })
    : [];

  return offered;
}

export type { ListedModel, ModelList, ModelOffer, OfferedModel, OfferedModelKind };
export { buildModelList, listOfferedModels, loadOfferedModels };
