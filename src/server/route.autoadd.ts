import { buildProviderRegistry, resolveConnection } from "./provider.registry.ts";
import type { RouteSetting } from "./route.resolve.ts";
import type { LoadedSettings, SettingsResult } from "./settings.contract.ts";
import type { SettingsService } from "./settings.service.ts";

const CATCH_ALL = "*";

// why: saving a free provider's key puts that provider at the end of the Any model list on Automatic when it is not there yet, so the key works without a second screen (developer, 2026-11-26); other providers stay as the user ordered them
function watchKeyAdditions(settings: SettingsService): SettingsService {
  const watched: SettingsService = {
    ...settings,
    setKey: (name, value) => saveKeyAndJoin(settings, name, value),
  };

  return watched;
}

async function saveKeyAndJoin(
  settings: SettingsService,
  name: string,
  value: string,
): Promise<SettingsResult<undefined>> {
  const saved = await settings.setKey(name, value);

  if (!saved.isOk) {
    return saved;
  }

  const loaded = await settings.load();
  const ready = listReadyFreeProviders(loaded, name);
  const routes = loaded.isOk ? addToCatchAll(loaded.value.settings.routes, ready) : undefined;

  if (routes !== undefined) {
    await settings.saveRoutes(routes);
  }

  return saved;
}

// why: only the providers that read the saved variable, as their key or inside their base URL, and that now have every variable they need
function listReadyFreeProviders(
  loaded: SettingsResult<LoadedSettings>,
  variable: string,
): string[] {
  if (!loaded.isOk) {
    return [];
  }

  const registry = buildProviderRegistry(loaded.value.settings.providers);
  const ready = registry.isOk
    ? [...registry.value.values()]
        .filter((provider) => provider.tier === "free")
        .filter(
          (provider) =>
            provider.keyVariable === variable || provider.baseUrl.includes(`{${variable}}`),
        )
        .filter((provider) => resolveConnection(provider, loaded.value.keys).isOk)
        .map((provider) => provider.id)
    : [];

  return ready;
}

// why: with no route at all the list is created; routes without a catch-all mean the user chose names only, so nothing is added
function addToCatchAll(
  routes: readonly RouteSetting[],
  providerIds: readonly string[],
): RouteSetting[] | undefined {
  const catchAll = routes.find((route) => route.model === CATCH_ALL);
  const missing = providerIds.filter(
    (id) => !(catchAll?.chain ?? []).some((entry) => entry.provider === id),
  );

  if (missing.length === 0 || (catchAll === undefined && routes.length > 0)) {
    return undefined;
  }

  const added = missing.map((provider) => ({ provider }));
  const updated =
    catchAll === undefined
      ? [{ model: CATCH_ALL, chain: added }]
      : routes.map((route) =>
          route === catchAll ? { ...route, chain: [...route.chain, ...added] } : route,
        );

  return updated;
}

export { addToCatchAll, watchKeyAdditions };
