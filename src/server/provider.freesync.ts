import { checkProviders, readsFreeList } from "./provider.check.ts";
import { saveFreeModels } from "./provider.freelist.ts";
import { buildProviderRegistry } from "./provider.registry.ts";
import type { SettingsService } from "./settings.service.ts";
import type { UpstreamTransport } from "./upstream.contract.ts";

type FreeSyncRequest = {
  settings: SettingsService;
  transport: UpstreamTransport;
  variable: string;
  signal: AbortSignal;
};

// why: a saved key is the moment the user expects the free models of that provider to show up, so the list is read then, and a failed read leaves the models as they were
async function syncFreeListsForKey(request: FreeSyncRequest): Promise<void> {
  const loaded = await request.settings.load();
  const registry = loaded.isOk ? buildProviderRegistry(loaded.value.settings.providers) : undefined;

  if (!loaded.isOk || registry === undefined || !registry.isOk) {
    return;
  }

  const listing = [...registry.value.values()].filter(
    (provider) => provider.keyVariable === request.variable && readsFreeList(provider),
  );
  const checks = await checkProviders(
    new Map(listing.map((provider) => [provider.id, provider])),
    loaded.value.keys,
    { transport: request.transport, signal: request.signal },
  );

  for (const checked of checks) {
    if (checked.freeModels !== undefined) {
      await saveFreeModels(request.settings, {
        providerId: checked.provider,
        models: checked.freeModels,
      });
    }
  }
}

export { syncFreeListsForKey };
