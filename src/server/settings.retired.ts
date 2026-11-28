import {
  PROVIDER_FIELDS,
  type ProviderRegistry,
  type ProviderSetting,
} from "./provider.registry.ts";
import type { RouteSetting } from "./route.resolve.ts";

// why: a preset removed from flex-patchbay still sits in older settings files, so its entries are dropped once the file is validated and those files keep loading; Groq left on 2026-11-27 because its free tier refuses every agent-sized request (docs/wire-contracts.md)
const RETIRED_PROVIDER_IDS: ReadonlySet<string> = new Set(["groq"]);

// why: an entry that defines a retired id in full, key included, is the user's own custom provider and stays; anything less only adjusted the old preset
function isRetiredOverride(provider: unknown): boolean {
  if (typeof provider !== "object" || provider === null) {
    return false;
  }

  const setting = provider as Readonly<Record<string, unknown>>;
  const isRetired =
    typeof setting.id === "string" &&
    RETIRED_PROVIDER_IDS.has(setting.id) &&
    [...PROVIDER_FIELDS, "keyVariable"].some((field) => setting[field] === undefined);

  return isRetired;
}

function isRetiredReference(provider: unknown, registry: ProviderRegistry): boolean {
  const isRetired =
    typeof provider === "string" && RETIRED_PROVIDER_IDS.has(provider) && !registry.has(provider);

  return isRetired;
}

// why: validation runs on the file as written so every error names the file's own index; only then do retired entries go, and a route left with no entry goes too
function dropRetired(
  providers: readonly ProviderSetting[],
  routes: readonly RouteSetting[],
  registry: ProviderRegistry,
): { providers: ProviderSetting[]; routes: RouteSetting[] } {
  const keptProviders = providers.filter((provider) => !isRetiredOverride(provider));
  const keptRoutes = routes.flatMap((route) => {
    const chain = route.chain.filter((entry) => !isRetiredReference(entry.provider, registry));

    return chain.length === 0 ? [] : [{ ...route, chain }];
  });
  const kept = { providers: keptProviders, routes: keptRoutes };

  return kept;
}

export { dropRetired, isRetiredOverride, isRetiredReference, RETIRED_PROVIDER_IDS };
