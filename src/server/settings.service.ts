import path from "node:path";
import { writeAtomic } from "./file.write.ts";
import { buildProviderRegistry, type Provider, type ProviderSetting } from "./provider.registry.ts";
import type { RouteSetting } from "./route.resolve.ts";
import { maskSecret } from "./secret.redact.ts";
import type { SecretVault, VaultStorage } from "./secret.vault.ts";
import {
  type LoadedSettings,
  SETTINGS_FILE_NAME,
  SETTINGS_VERSION,
  type SettingsFile,
  type SettingsResult,
} from "./settings.contract.ts";
import {
  createKeyStore,
  type FoundKey,
  type KeySource,
  type KeyStore,
} from "./settings.key-store.ts";
import { loadSettingsFile } from "./settings.load.ts";
import { validateSections } from "./settings.validate.ts";

type VariableStatus = {
  name: string;
  isSet: boolean;
  hint: string | undefined;
  source: KeySource | undefined;
};
type SettingsView = {
  providers: Provider[];
  overrides: ProviderSetting[];
  routes: RouteSetting[];
  variables: VariableStatus[];
  storage: VaultStorage;
};

type KeyedSettings = { loaded: LoadedSettings; found: Readonly<Record<string, FoundKey>> };

type SettingsService = {
  load: () => Promise<SettingsResult<LoadedSettings>>;
  read: () => Promise<SettingsResult<SettingsView>>;
  setKey: KeyStore["set"];
  removeKey: KeyStore["remove"];
  saveProviders: (providers: ProviderSetting[]) => Promise<SettingsResult<SettingsView>>;
  saveRoutes: (routes: RouteSetting[]) => Promise<SettingsResult<SettingsView>>;
};

const BASE_URL_VARIABLE = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
// why: a short value is mostly its last four characters, so it shows only as set (Epic 6 SPEC)
const MIN_HINTED_LENGTH = 12;

type SettingsPlace = { directory: string; keyStore: KeyStore; storage: VaultStorage };

function createSettingsService(
  directory: string,
  environment: Readonly<Record<string, string | undefined>> = process.env,
  vault?: SecretVault,
): SettingsService {
  const place: SettingsPlace = {
    directory,
    keyStore: createKeyStore(directory, environment, vault),
    storage: vault?.storage ?? "file",
  };
  let pending: Promise<unknown> = Promise.resolve();
  const service: SettingsService = {
    load: () => loadConfiguredSettings(place),
    read: () => readSettings(place),
    setKey: place.keyStore.set,
    removeKey: place.keyStore.remove,
    saveProviders: (providers) => schedule(() => saveSettings(place, { providers })),
    saveRoutes: (routes) => schedule(() => saveSettings(place, { routes })),
  };

  function schedule(
    operation: () => Promise<SettingsResult<SettingsView>>,
  ): Promise<SettingsResult<SettingsView>> {
    const next = pending.then(operation, operation);

    pending = next;

    return next;
  }

  return service;
}

async function loadConfiguredSettings(
  place: SettingsPlace,
): Promise<SettingsResult<LoadedSettings>> {
  const keyed = await loadKeyedSettings(place);
  const loaded: SettingsResult<LoadedSettings> = keyed.isOk
    ? { isOk: true, value: keyed.value.loaded }
    : keyed;

  return loaded;
}

async function loadKeyedSettings(place: SettingsPlace): Promise<SettingsResult<KeyedSettings>> {
  const { directory, keyStore } = place;
  const loaded = await loadSettingsFile(path.join(directory, SETTINGS_FILE_NAME));

  if (!loaded.isOk) {
    return loaded;
  }

  const registry = buildProviderRegistry(loaded.value.providers);

  if (!registry.isOk) {
    const failed = describeIncomplete(directory, registry.error);

    return failed;
  }

  const variableNames = listVariables([...registry.value.values()]);
  const keyResults = await Promise.all(
    variableNames.map(async (name) => ({ name, result: await keyStore.find(name) })),
  );
  const failedKey = keyResults.find((entry) => !entry.result.isOk);

  if (failedKey !== undefined && !failedKey.result.isOk) {
    const failed: SettingsResult<KeyedSettings> = failedKey.result;

    return failed;
  }

  const found = Object.fromEntries(
    keyResults.map(({ name, result }) => [name, result.isOk ? result.value : undefined]),
  );
  const keys = Object.fromEntries(
    Object.entries(found).flatMap(([name, key]) => (key === undefined ? [] : [[name, key.value]])),
  );
  const combined: SettingsResult<KeyedSettings> = {
    isOk: true,
    value: { loaded: { directory, settings: loaded.value, keys }, found },
  };

  return combined;
}

async function readSettings(place: SettingsPlace): Promise<SettingsResult<SettingsView>> {
  const keyed = await loadKeyedSettings(place);

  if (!keyed.isOk) {
    return keyed;
  }

  const { loaded, found } = keyed.value;
  const registry = buildProviderRegistry(loaded.settings.providers);

  if (!registry.isOk) {
    const failed = describeIncomplete(place.directory, registry.error);

    return failed;
  }

  const providers = [...registry.value.values()];
  const variables = listVariables(providers).map((name) => describeVariable(name, found[name]));
  const view: SettingsView = {
    providers,
    overrides: loaded.settings.providers,
    routes: loaded.settings.routes,
    variables,
    storage: place.storage,
  };
  const shown: SettingsResult<SettingsView> = { isOk: true, value: view };

  return shown;
}

// why: the page shows a masked tail and where the key lives; the full value never leaves the server (Epic 6 SPEC)
function describeVariable(name: string, key: FoundKey): VariableStatus {
  const value = key?.value ?? "";
  const status: VariableStatus = {
    name,
    isSet: value !== "",
    hint: value.length >= MIN_HINTED_LENGTH ? maskSecret(value) : undefined,
    source: key?.source,
  };

  return status;
}

async function saveSettings(
  place: SettingsPlace,
  change: { providers?: ProviderSetting[]; routes?: RouteSetting[] },
): Promise<SettingsResult<SettingsView>> {
  const file = path.join(place.directory, SETTINGS_FILE_NAME);
  const loaded = await loadSettingsFile(file);

  if (!loaded.isOk) {
    return loaded;
  }

  const next: SettingsFile = {
    version: SETTINGS_VERSION,
    providers: change.providers ?? loaded.value.providers,
    routes: change.routes ?? loaded.value.routes,
  };
  const validated = validateSections(file, next);

  if (!validated.isOk) {
    return validated;
  }

  const cleaned: SettingsFile = { version: SETTINGS_VERSION, ...validated.value };
  const saved = await writeAtomic(file, `${JSON.stringify(cleaned, null, 2)}\n`);

  if (!saved.isOk) {
    return saved;
  }

  const read = await readSettings(place);

  return read;
}

function listVariables(providers: Provider[]): string[] {
  const names = [
    ...new Set(
      providers.flatMap((provider) => [
        ...(provider.keyVariable === undefined ? [] : [provider.keyVariable]),
        ...[...provider.baseUrl.matchAll(BASE_URL_VARIABLE)].map((match) => match[1] ?? ""),
      ]),
    ),
  ];

  return names;
}

function describeIncomplete(
  directory: string,
  incomplete: { index: number; id: string; missing: string[] },
): SettingsResult<never> {
  const failed: SettingsResult<never> = {
    isOk: false,
    error: {
      file: path.join(directory, SETTINGS_FILE_NAME),
      key: `providers[${incomplete.index}]`,
      reason: `provider ${incomplete.id} is missing ${incomplete.missing.join(", ")}`,
      fix: "complete the provider definition",
    },
  };

  return failed;
}

export type { SettingsService, SettingsView, VariableStatus };
export { createSettingsService };
