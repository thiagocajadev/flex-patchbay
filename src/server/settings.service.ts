import path from "node:path";
import { buildProviderRegistry, type Provider, type ProviderSetting } from "./provider.registry.ts";
import type { RouteSetting } from "./route.resolve.ts";
import {
  type LoadedSettings,
  SETTINGS_FILE_NAME,
  SETTINGS_VERSION,
  type SettingsFile,
  type SettingsResult,
} from "./settings.contract.ts";
import { createKeyStore, type KeyStore, writeAtomic } from "./settings.key-store.ts";
import { loadSettingsFile } from "./settings.load.ts";
import { validateSections } from "./settings.validate.ts";

type VariableStatus = { name: string; isSet: boolean };
type SettingsView = {
  providers: Provider[];
  overrides: ProviderSetting[];
  routes: RouteSetting[];
  variables: VariableStatus[];
};

type SettingsService = {
  load: () => Promise<SettingsResult<LoadedSettings>>;
  read: () => Promise<SettingsResult<SettingsView>>;
  setKey: KeyStore["set"];
  removeKey: KeyStore["remove"];
  saveProviders: (providers: ProviderSetting[]) => Promise<SettingsResult<SettingsView>>;
  saveRoutes: (routes: RouteSetting[]) => Promise<SettingsResult<SettingsView>>;
};

const BASE_URL_VARIABLE = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

function createSettingsService(
  directory: string,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): SettingsService {
  const keyStore = createKeyStore(directory, environment);
  let pending: Promise<unknown> = Promise.resolve();
  const service: SettingsService = {
    load: () => loadConfiguredSettings(directory, keyStore),
    read: () => readSettings(directory, keyStore),
    setKey: keyStore.set,
    removeKey: keyStore.remove,
    saveProviders: (providers) => schedule(() => saveSettings(directory, keyStore, { providers })),
    saveRoutes: (routes) => schedule(() => saveSettings(directory, keyStore, { routes })),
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
  directory: string,
  keyStore: KeyStore,
): Promise<SettingsResult<LoadedSettings>> {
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
    variableNames.map(async (name) => ({ name, result: await keyStore.get(name) })),
  );
  const failedKey = keyResults.find((entry) => !entry.result.isOk);

  if (failedKey !== undefined && !failedKey.result.isOk) {
    const failed: SettingsResult<LoadedSettings> = failedKey.result;

    return failed;
  }

  const keys = Object.fromEntries(
    keyResults.flatMap(({ name, result }) =>
      result.isOk && result.value !== undefined ? [[name, result.value]] : [],
    ),
  );
  const combined: SettingsResult<LoadedSettings> = {
    isOk: true,
    value: { directory, settings: loaded.value, keys },
  };

  return combined;
}

async function readSettings(
  directory: string,
  keyStore: KeyStore,
): Promise<SettingsResult<SettingsView>> {
  const loaded = await loadConfiguredSettings(directory, keyStore);

  if (!loaded.isOk) {
    return loaded;
  }

  const registry = buildProviderRegistry(loaded.value.settings.providers);

  if (!registry.isOk) {
    const failed = describeIncomplete(directory, registry.error);

    return failed;
  }

  const providers = [...registry.value.values()];
  const variables = listVariables(providers).map((name) => ({
    name,
    isSet: Boolean(loaded.value.keys[name]),
  }));
  const view: SettingsView = {
    providers,
    overrides: loaded.value.settings.providers,
    routes: loaded.value.settings.routes,
    variables,
  };
  const shown: SettingsResult<SettingsView> = { isOk: true, value: view };

  return shown;
}

async function saveSettings(
  directory: string,
  keyStore: KeyStore,
  change: { providers?: ProviderSetting[]; routes?: RouteSetting[] },
): Promise<SettingsResult<SettingsView>> {
  const file = path.join(directory, SETTINGS_FILE_NAME);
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

  const saved = await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`);

  if (!saved.isOk) {
    return saved;
  }

  const read = await readSettings(directory, keyStore);

  return read;
}

function listVariables(providers: Provider[]): string[] {
  const names = [
    ...new Set(
      providers.flatMap((provider) => [
        provider.keyVariable,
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
