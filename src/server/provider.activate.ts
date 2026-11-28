import type { ApiErrorCode, ApiProblem } from "./api.envelope.ts";
import { detectModels } from "./provider.detect.ts";
import {
  BASE_URL_VARIABLE,
  buildProviderRegistry,
  type Provider,
  type ProviderSetting,
} from "./provider.registry.ts";
import { addToCatchAll } from "./route.autoadd.ts";
import type { SettingsService } from "./settings.service.ts";
import type { UpstreamTransport } from "./upstream.contract.ts";

type ActivationResult = { isOk: true } | { isOk: false; problem: ApiProblem };

type Activation = {
  settings: SettingsService;
  transport: UpstreamTransport;
  providerId: string;
  signal: AbortSignal;
};

const STATUS_BAD_REQUEST = 400;
const STATUS_NOT_FOUND = 404;
const STATUS_CONFLICT = 409;
const STATUS_UNAVAILABLE = 503;
const NOT_ACTIVATED = "The provider was not activated";
const ERROR_CODES: ReadonlyMap<number, ApiErrorCode> = new Map<number, ApiErrorCode>([
  [STATUS_BAD_REQUEST, "INVALID_INPUT"],
  [STATUS_NOT_FOUND, "NOT_FOUND"],
  [STATUS_CONFLICT, "CONFLICT"],
  [STATUS_UNAVAILABLE, "UNAVAILABLE"],
]);

// why: activating reads the installed models first and saves nothing when that fails; on success the provider joins the end of the Any model list, and the watched settings refresh the harnesses (Ollama SPEC)
async function activateProvider(activation: Activation): Promise<ActivationResult> {
  const { settings, transport, providerId, signal } = activation;
  const loaded = await settings.load();

  if (!loaded.isOk) {
    const unreadable = failActivation(STATUS_CONFLICT, loaded.error.reason);

    return unreadable;
  }

  const registry = buildProviderRegistry(loaded.value.settings.providers);
  const provider = registry.isOk ? registry.value.get(providerId) : undefined;

  if (provider === undefined || provider.keyVariable !== undefined) {
    const refused =
      provider === undefined
        ? failActivation(STATUS_NOT_FOUND, `no provider has the id "${providerId}"`)
        : failActivation(
            STATUS_BAD_REQUEST,
            `${provider.label} uses a key, so it is never activated`,
          );

    return refused;
  }

  const missingVariables = listMissingVariables(provider, loaded.value.keys);

  if (missingVariables.length > 0) {
    const unset = failActivation(
      STATUS_BAD_REQUEST,
      `the base URL of ${provider.label} needs ${missingVariables.join(" and ")}, which is not set`,
    );

    return unset;
  }

  const reachable = { ...provider, baseUrl: fillBaseUrl(provider, loaded.value.keys) };
  const detected = await detectModels(reachable, transport, signal);

  if (!detected.isOk) {
    const silent = failActivation(STATUS_UNAVAILABLE, `${detected.reason}. Fix: ${detected.fix}`);

    return silent;
  }

  const saved = await saveActivation(settings, providerId, detected.models);

  return saved;
}

// why: reading the models can take seconds, so the save starts from the settings as they are now, and a change saved meanwhile survives (review 2026-11-27)
async function saveActivation(
  settings: SettingsService,
  providerId: string,
  models: string[],
): Promise<ActivationResult> {
  const current = await settings.load();

  if (!current.isOk) {
    const unreadable = failActivation(STATUS_CONFLICT, current.error.reason);

    return unreadable;
  }

  const { providers, routes } = current.value.settings;
  const wasEnabled = providers.some((setting) => setting.id === providerId && setting.enabled);
  const savedProviders = await settings.saveProviders(
    mergeActivation(providers, providerId, models),
  );

  if (!savedProviders.isOk) {
    const notSaved = failActivation(STATUS_CONFLICT, savedProviders.error.reason);

    return notSaved;
  }

  // why: only switching on joins the Any model list; Update models keeps the list as the user left it (review 2026-11-27)
  const nextRoutes = wasEnabled ? undefined : addToCatchAll(routes, [providerId]);
  const savedRoutes = nextRoutes === undefined ? undefined : await settings.saveRoutes(nextRoutes);

  if (savedRoutes !== undefined && !savedRoutes.isOk) {
    const notListed = failActivation(STATUS_CONFLICT, savedRoutes.error.reason);

    return notListed;
  }

  const activated: ActivationResult = { isOk: true };

  return activated;
}

function listMissingVariables(
  provider: Provider,
  keys: Readonly<Record<string, string>>,
): string[] {
  const missing = [...provider.baseUrl.matchAll(BASE_URL_VARIABLE)]
    .map((match) => match[1] ?? "")
    .filter((variable) => (keys[variable] ?? "").trim() === "");

  return missing;
}

// why: a custom local provider may name its host through a {VARIABLE}, which detect must fill like any request does
function fillBaseUrl(provider: Provider, keys: Readonly<Record<string, string>>): string {
  const filled = provider.baseUrl.replace(BASE_URL_VARIABLE, (_, variable: string) =>
    encodeURIComponent(keys[variable] ?? ""),
  );

  return filled;
}

function mergeActivation(
  providers: readonly ProviderSetting[],
  providerId: string,
  models: string[],
): ProviderSetting[] {
  const activated = { enabled: true, models };
  const isListed = providers.some((setting) => setting.id === providerId);
  const merged = isListed
    ? providers.map((setting) =>
        setting.id === providerId ? { ...setting, ...activated } : setting,
      )
    : [...providers, { id: providerId, ...activated }];

  return merged;
}

function failActivation(status: number, detail: string): ActivationResult {
  const failed: ActivationResult = {
    isOk: false,
    problem: {
      status,
      code: ERROR_CODES.get(status) ?? "CONFLICT",
      title: NOT_ACTIVATED,
      detail,
    },
  };

  return failed;
}

export { activateProvider };
