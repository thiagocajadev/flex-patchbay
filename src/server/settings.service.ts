import path from "node:path";
import { writeAtomic } from "./file.write.ts";
import { type BindingEntry, describeHost, type KeyRing, readOrigin } from "./key.binding.ts";
import {
  buildProviderRegistry,
  fillBaseUrl,
  listNeededVariables,
  listSavedOrigins,
  listUnboundVariables,
  type Provider,
  type ProviderSetting,
} from "./provider.registry.ts";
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
  hosts: string[];
  // why: where the key was saved for, which the page names when a provider moved away from it
  savedFor: string[];
};
type SettingsView = {
  providers: Provider[];
  overrides: ProviderSetting[];
  routes: RouteSetting[];
  variables: VariableStatus[];
  unbound: Record<string, string[]>;
  storage: VaultStorage;
};

type KeyedSettings = { loaded: LoadedSettings; found: Readonly<Record<string, FoundKey>> };

type SettingsService = {
  load: () => Promise<SettingsResult<LoadedSettings>>;
  read: () => Promise<SettingsResult<SettingsView>>;
  setKey: (name: string, value: string) => Promise<SettingsResult<undefined>>;
  removeKey: KeyStore["remove"];
  saveProviders: (providers: ProviderSetting[]) => Promise<SettingsResult<SettingsView>>;
  saveRoutes: (routes: RouteSetting[]) => Promise<SettingsResult<SettingsView>>;
  bindSavedKeys: () => Promise<SettingsResult<undefined>>;
};

const BASE_URL_VARIABLE = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
// why: a short value is mostly its last four characters, so it shows only as set (Epic 6 SPEC)
const MIN_HINTED_LENGTH = 12;

type SettingsPlace = {
  directory: string;
  keyStore: KeyStore;
  storage: VaultStorage;
  migration?: Promise<SettingsResult<undefined>>;
};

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
    setKey: (name, value) => saveKey(place, name, value),
    removeKey: place.keyStore.remove,
    saveProviders: (providers) => schedule(() => saveSettings(place, { providers })),
    saveRoutes: (routes) => schedule(() => saveSettings(place, { routes })),
    bindSavedKeys: () => {
      place.migration ??= migrateBindings(place);

      return place.migration;
    },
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
  await place.migration;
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
  const values = Object.fromEntries(
    Object.entries(found).flatMap(([name, key]) => (key === undefined ? [] : [[name, key.value]])),
  );
  const ring = await readKeyRing(keyStore, values);

  if (!ring.isOk) {
    return ring;
  }

  const combined: SettingsResult<KeyedSettings> = {
    isOk: true,
    value: { loaded: { directory, settings: loaded.value, keys: ring.value }, found },
  };

  return combined;
}

async function readKeyRing(
  keyStore: KeyStore,
  values: Readonly<Record<string, string>>,
): Promise<SettingsResult<KeyRing>> {
  const stored = await keyStore.readBindings();

  if (!stored.isOk) {
    return stored;
  }

  const ring: SettingsResult<KeyRing> = {
    isOk: true,
    value: { values, bindings: stored.value.bindings },
  };

  return ring;
}

// why: keys saved before bindings existed are bound once, to the hosts their providers name at the first start of this version (trust on first use, key binding SPEC); later changes need the key again. Only the proxy's own settings service binds, through the one vault instance that also creates the access token, since two instances writing the vault at once lose one change
async function migrateBindings(place: SettingsPlace): Promise<SettingsResult<undefined>> {
  const stored = await place.keyStore.readBindings();

  if (!stored.isOk || stored.value.isMigrated) {
    const settled: SettingsResult<undefined> = stored.isOk
      ? { isOk: true, value: undefined }
      : stored;

    return settled;
  }

  const keyed = await loadKeyedSettings(place);

  if (!keyed.isOk) {
    return keyed;
  }

  const ring = keyed.value.loaded.keys;
  const registry = buildProviderRegistry(keyed.value.loaded.settings.providers);
  const providers = registry.isOk ? [...registry.value.values()] : [];
  const entries = providers.flatMap((provider) =>
    listBindingEntries(provider, ring, listUnboundVariables(provider, ring)),
  );
  const migrated = await place.keyStore.bind(entries, true);

  return migrated;
}

function listBindingEntries(
  provider: Provider,
  ring: KeyRing,
  variables: readonly string[],
): BindingEntry[] {
  const origin = readOrigin(fillBaseUrl(provider, ring.values));
  const entries = variables.map((variable) => ({
    variable,
    origin,
    value: ring.values[variable] ?? "",
  }));

  return entries;
}

// why: whoever types a key binds it to the hosts of the providers that name it right now, which the page shows next to the field; a key in the environment that differs from the typed one stays unbound
async function saveKey(
  place: SettingsPlace,
  name: string,
  value: string,
): Promise<SettingsResult<undefined>> {
  const saved = await place.keyStore.set(name, value);

  if (!saved.isOk) {
    return saved;
  }

  const keyed = await loadKeyedSettings(place);

  if (!keyed.isOk) {
    return keyed;
  }

  const registry = buildProviderRegistry(keyed.value.loaded.settings.providers);
  const typed: KeyRing = {
    values: { ...keyed.value.loaded.keys.values, [name]: value },
    bindings: keyed.value.loaded.keys.bindings,
  };
  const naming = registry.isOk
    ? [...registry.value.values()].filter((provider) =>
        listNeededVariables(provider).includes(name),
      )
    : [];
  const entries = naming.flatMap((provider) => listBindingEntries(provider, typed, [name]));
  const bound = await place.keyStore.bind(entries);

  return bound;
}

async function readSettings(place: SettingsPlace): Promise<SettingsResult<SettingsView>> {
  await place.migration;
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
  const variables = listVariables(providers).map((name) =>
    describeVariable(name, found[name], {
      hosts: listUsedHosts(providers, loaded.keys, name),
      savedFor: listSavedHosts(loaded.keys, name),
    }),
  );
  const view: SettingsView = {
    providers,
    overrides: loaded.settings.providers,
    routes: loaded.settings.routes,
    variables,
    unbound: listUnboundByProvider(providers, loaded.keys),
    storage: place.storage,
  };
  const shown: SettingsResult<SettingsView> = { isOk: true, value: view };

  return shown;
}

// why: the page shows a masked tail and where the key lives; the full value never leaves the server (Epic 6 SPEC)
function describeVariable(
  name: string,
  key: FoundKey,
  places: Pick<VariableStatus, "hosts" | "savedFor">,
): VariableStatus {
  const value = key?.value ?? "";
  const isSet = value !== "";
  const status: VariableStatus = {
    name,
    isSet,
    hint: value.length >= MIN_HINTED_LENGTH ? maskSecret(value) : undefined,
    source: key?.source,
    hosts: places.hosts,
    savedFor: isSet ? places.savedFor : [],
  };

  return status;
}

// why: a key saved for another host leaves its provider not ready, and the page says which field to save again
function listUnboundByProvider(
  providers: readonly Provider[],
  ring: KeyRing,
): Record<string, string[]> {
  const entries = providers
    .map((provider) => [provider.id, listUnboundVariables(provider, ring)] as const)
    .filter(([, variables]) => variables.length > 0);
  const unbound = Object.fromEntries(entries);

  return unbound;
}

// why: the page names where a key goes, so a moved base URL shows before anything is sent
function listUsedHosts(providers: readonly Provider[], ring: KeyRing, name: string): string[] {
  const hosts = providers
    .filter(
      (provider) =>
        listNeededVariables(provider).includes(name) &&
        ring.values[name] !== undefined &&
        !listUnboundVariables(provider, ring).includes(name),
    )
    .map((provider) => describeHost(readOrigin(fillBaseUrl(provider, ring.values))));
  const unique = [...new Set(hosts)];

  return unique;
}

function listSavedHosts(ring: KeyRing, name: string): string[] {
  const hosts = [...new Set(listSavedOrigins(name, ring).map(describeHost))];

  return hosts;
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
