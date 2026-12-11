import type { CooldownTracker } from "./fallback.policy.ts";
import { buildProviderRegistry, type ProviderSetting } from "./provider.registry.ts";
import type { LoadedSettings, SettingsResult } from "./settings.contract.ts";
import type { SettingsService } from "./settings.service.ts";

// why: a rest stands for a failure the developer may just have fixed (a key, a base URL, a model list), so a successful save ends the rests of the providers it touched; a route only says which entries to use, so saving routes ends none
function releaseRestsOnSave(
  settings: SettingsService,
  cooldowns: CooldownTracker,
): SettingsService {
  const endRests = (providerIds: readonly string[]) => {
    for (const provider of providerIds) {
      cooldowns.end({ provider });
    }
  };
  const released: SettingsService = {
    ...settings,
    setKey: async (name, value) => {
      const saved = await settings.setKey(name, value);

      if (saved.isOk) {
        endRests(listKeyReaders(await settings.load(), name));
      }

      return saved;
    },
    removeKey: async (name) => {
      const readers = listKeyReaders(await settings.load(), name);
      const removed = await settings.removeKey(name);

      if (removed.isOk) {
        endRests(readers);
      }

      return removed;
    },
    saveProviders: async (providers) => {
      const before = await settings.load();
      const saved = await settings.saveProviders(providers);

      if (saved.isOk) {
        endRests(listChangedProviders(before, await settings.load()));
      }

      return saved;
    },
  };

  return released;
}

// why: a provider reads a variable as its key or inside its base URL, as the Azure preset does with its resource name
function listKeyReaders(loaded: SettingsResult<LoadedSettings>, variable: string): string[] {
  if (!loaded.isOk) {
    return [];
  }

  const registry = buildProviderRegistry(loaded.value.settings.providers);
  const readers = registry.isOk
    ? [...registry.value.values()]
        .filter(
          (provider) =>
            provider.keyVariable === variable || provider.baseUrl.includes(`{${variable}}`),
        )
        .map((provider) => provider.id)
    : [];

  return readers;
}

// why: both sides are read back from the file, so the comparison sees the stored form and not the page's key order; an unreadable file before the save counts every saved provider as changed
function listChangedProviders(
  before: SettingsResult<LoadedSettings>,
  after: SettingsResult<LoadedSettings>,
): string[] {
  const previous = describeProviders(before.isOk ? before.value.settings.providers : []);
  const current = describeProviders(after.isOk ? after.value.settings.providers : []);
  const providerIds = new Set([...previous.keys(), ...current.keys()]);
  const changed = [...providerIds].filter((id) => previous.get(id) !== current.get(id));

  return changed;
}

function describeProviders(providers: readonly ProviderSetting[]): Map<string, string> {
  const described = new Map(providers.map((provider) => [provider.id, JSON.stringify(provider)]));

  return described;
}

export { releaseRestsOnSave };
