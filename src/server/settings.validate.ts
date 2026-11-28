import type { UpstreamProtocol } from "./conversation.contract.ts";
import {
  BASE_URL_VARIABLE,
  buildProviderRegistry,
  PAID_GUARD_FIELDS,
  PROVIDER_FIELDS,
  PROVIDER_PRESETS,
  type Provider,
  type ProviderRegistry,
  type ProviderSetting,
} from "./provider.registry.ts";
import type { RouteSetting } from "./route.resolve.ts";
import {
  checkField,
  checkObject,
  checkUnique,
  describeInvalid,
  describeValue,
  type FieldRule,
  failSettings,
  type Located,
} from "./settings.check.ts";
import type { SettingsError, SettingsResult } from "./settings.contract.ts";
import { dropRetired, isRetiredOverride, isRetiredReference } from "./settings.retired.ts";

type SettingsSections = { providers: ProviderSetting[]; routes: RouteSetting[] };

type ChainEntrySetting = RouteSetting["chain"][number];

const SETTINGS_FIELDS = ["version", "providers", "routes"];
const ROUTE_FIELDS = ["model", "chain"];
const CHAIN_FIELDS = ["provider", "model"];
const PROVIDER_ID = /^[a-z0-9][a-z0-9-]*$/;
const UPSTREAM_PROTOCOLS: ReadonlySet<UpstreamProtocol> = new Set([
  "openai-chat",
  "openai-responses",
  "anthropic-messages",
]);
const KEY_VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HTTP_URL = /^https?:\/\/\S+$/;
const BRACE = /[{}]/;
const ROUTE_MODEL = /^[^*\s]+\*?$|^\*$/;

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

const isBaseUrl = (value: unknown): boolean => {
  if (
    typeof value !== "string" ||
    !HTTP_URL.test(value) ||
    BRACE.test(value.replace(BASE_URL_VARIABLE, ""))
  ) {
    return false;
  }

  try {
    const parsed = new URL(value.replace(BASE_URL_VARIABLE, "variable"));
    const isClean =
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.search === "" &&
      parsed.hash === "";

    return isClean;
  } catch {
    return false;
  }
};

// why: a key is optional since local runtimes need none, and enabled switches such a provider on (Ollama SPEC)
const ALLOWED_PROVIDER_FIELDS: readonly (keyof Provider)[] = [
  ...PROVIDER_FIELDS,
  "keyVariable",
  "enabled",
  ...PAID_GUARD_FIELDS,
];

const PROVIDER_RULES: Readonly<Record<keyof Provider, FieldRule>> = {
  id: {
    expectation: "an id of lowercase letters, digits and dashes",
    isValid: (value) => typeof value === "string" && PROVIDER_ID.test(value),
  },
  label: { expectation: "a non-empty text", isValid: isText },
  protocol: {
    expectation: '"openai-chat", "openai-responses" or "anthropic-messages"',
    isValid: (value) => UPSTREAM_PROTOCOLS.has(value as UpstreamProtocol),
  },
  baseUrl: {
    expectation: "a URL starting with https:// or http://, with {VARIABLE} placeholders only",
    isValid: isBaseUrl,
  },
  keyVariable: {
    expectation: "a variable name of letters, digits and underscores, such as NVIDIA_API_KEY",
    isValid: (value) => typeof value === "string" && KEY_VARIABLE.test(value),
  },
  models: {
    expectation: "a list of model ids",
    isValid: (value) => Array.isArray(value) && value.every(isText),
  },
  tier: {
    expectation: '"free" or "paid"',
    isValid: (value) => value === "free" || value === "paid",
  },
  allowPaid: { expectation: "true or false", isValid: (value) => typeof value === "boolean" },
  enabled: { expectation: "true or false", isValid: (value) => typeof value === "boolean" },
  dailyRequestCap: {
    expectation: "a whole number of requests per day, 1 or more",
    isValid: (value) => Number.isInteger(value) && (value as number) >= 1,
  },
};

const ROUTE_MODEL_RULE: FieldRule = {
  expectation: 'a model name with no spaces, optionally ending in "*", or "*" alone',
  isValid: (value) => typeof value === "string" && ROUTE_MODEL.test(value),
};
// why: an entry without a model takes its provider's preset models, best first (Routes screen SPEC)
const CHAIN_MODEL_RULE: FieldRule = {
  expectation: "a model id, or no model for the provider's preset models",
  isValid: (value) => value === undefined || isText(value),
};

function validateSections(
  file: string,
  parsed: Readonly<Record<string, unknown>>,
): SettingsResult<SettingsSections> {
  const topLevelError = checkObject({ file, keyPath: "" }, parsed, SETTINGS_FIELDS);

  if (topLevelError !== undefined) {
    return failSettings(topLevelError);
  }

  const providersResult = validateProviders(
    file,
    parsed.providers === undefined ? [] : parsed.providers,
  );

  if (!providersResult.isOk) {
    return providersResult;
  }

  const registryResult = buildRegistry(file, providersResult.value);

  if (!registryResult.isOk) {
    return registryResult;
  }

  const routesResult = validateRoutes(
    file,
    parsed.routes === undefined ? [] : parsed.routes,
    registryResult.value,
  );
  const sections: SettingsResult<SettingsSections> = routesResult.isOk
    ? {
        isOk: true,
        value: dropRetired(providersResult.value, routesResult.value, registryResult.value),
      }
    : routesResult;

  return sections;
}

function validateProviders(file: string, value: unknown): SettingsResult<ProviderSetting[]> {
  if (!Array.isArray(value)) {
    const notList = describeInvalid({ file, keyPath: "providers" }, value, "a list of providers");

    return failSettings(notList);
  }

  const seenIds = new Set<string>();

  for (const [index, provider] of value.entries()) {
    const located = { file, keyPath: `providers[${index}]` };
    const id = (provider as ProviderSetting).id;
    const error =
      checkObject(located, provider, ALLOWED_PROVIDER_FIELDS) ??
      checkProviderFields(located, provider as Record<string, unknown>) ??
      checkUnique(located, { field: "id", value: id, seenValues: seenIds });

    if (error !== undefined) {
      return failSettings(error);
    }

    seenIds.add(id);
  }

  const providers: SettingsResult<ProviderSetting[]> = { isOk: true, value };

  return providers;
}

function checkProviderFields(
  located: Located,
  provider: Readonly<Record<string, unknown>>,
): SettingsError | undefined {
  const idError = checkField(located, { field: "id", value: provider.id, rule: PROVIDER_RULES.id });

  if (idError !== undefined) {
    return idError;
  }

  const presentFields = ALLOWED_PROVIDER_FIELDS.filter((field) => provider[field] !== undefined);
  const fieldErrors = presentFields.map((field) =>
    checkProviderField(located, field, provider[field]),
  );
  const firstError = fieldErrors.find((error) => error !== undefined);

  return firstError;
}

function checkProviderField(
  located: Located,
  field: keyof Provider,
  value: unknown,
): SettingsError | undefined {
  const rule = PROVIDER_RULES[field];

  if (field !== "baseUrl" && field !== "keyVariable") {
    const checked = checkField(located, { field, value, rule });

    return checked;
  }

  if (rule.isValid(value)) {
    return undefined;
  }

  const invalid: SettingsError = {
    file: located.file,
    key: `${located.keyPath}.${field}`,
    reason: `expected ${rule.expectation}; the value is hidden because it may contain a key`,
    fix: `set it to ${rule.expectation}`,
  };

  return invalid;
}

function buildRegistry(
  file: string,
  providers: ProviderSetting[],
): SettingsResult<ProviderRegistry> {
  const kept = providers.flatMap((provider, index) =>
    isRetiredOverride(provider) ? [] : [{ provider, index }],
  );
  const registryResult = buildProviderRegistry(kept.map((entry) => entry.provider));

  if (registryResult.isOk) {
    const keyedSwitch = findKeyedSwitch(file, providers, registryResult.value);

    return keyedSwitch === undefined ? registryResult : failSettings(keyedSwitch);
  }

  const { id, missing } = registryResult.error;
  const index = kept[registryResult.error.index]?.index ?? registryResult.error.index;
  const presetIds = PROVIDER_PRESETS.map((preset) => preset.id).join(", ");
  const incomplete = failSettings<ProviderRegistry>({
    file,
    key: `providers[${index}]`,
    reason: `"${id}" is not a preset, and a custom provider needs ${missing.join(", ")}`,
    fix: `add the missing fields, or use the id of a preset: ${presetIds}`,
  });

  return incomplete;
}

// why: "enabled" switches on a provider without a key; on a provider with one it would be ignored without a word (Ollama SPEC, A2)
function findKeyedSwitch(
  file: string,
  providers: readonly ProviderSetting[],
  registry: ProviderRegistry,
): SettingsError | undefined {
  const index = providers.findIndex(
    (setting) =>
      setting.enabled !== undefined && registry.get(setting.id)?.keyVariable !== undefined,
  );
  const setting = providers[index];

  if (setting === undefined) {
    return undefined;
  }

  const keyedSwitch: SettingsError = {
    file,
    key: `providers[${index}].enabled`,
    reason: `provider ${setting.id} uses a key, so "enabled" would have no effect`,
    fix: `remove "enabled"; ${setting.id} answers once its key is set`,
  };

  return keyedSwitch;
}

function validateRoutes(
  file: string,
  value: unknown,
  registry: ProviderRegistry,
): SettingsResult<RouteSetting[]> {
  if (!Array.isArray(value)) {
    const notList = describeInvalid({ file, keyPath: "routes" }, value, "a list of routes");

    return failSettings(notList);
  }

  const seenModels = new Set<string>();

  for (const [index, route] of value.entries()) {
    const located = { file, keyPath: `routes[${index}]` };
    const model = (route as RouteSetting).model;
    const error =
      checkObject(located, route, ROUTE_FIELDS) ??
      checkField(located, { field: "model", value: model, rule: ROUTE_MODEL_RULE }) ??
      checkUnique(located, { field: "model", value: model, seenValues: seenModels }) ??
      checkChain(located, (route as RouteSetting).chain, registry);

    if (error !== undefined) {
      return failSettings(error);
    }

    seenModels.add(model);
  }

  const routes: SettingsResult<RouteSetting[]> = { isOk: true, value };

  return routes;
}

function checkChain(
  located: Located,
  chain: unknown,
  registry: ProviderRegistry,
): SettingsError | undefined {
  const chainLocated = { file: located.file, keyPath: `${located.keyPath}.chain` };

  if (!Array.isArray(chain) || chain.length === 0) {
    return describeInvalid(chainLocated, chain, "a non-empty list of provider entries");
  }

  const entryErrors = chain.map((entry, index) => {
    const entryLocated = { file: located.file, keyPath: `${chainLocated.keyPath}[${index}]` };
    const { provider, model } = (entry ?? {}) as Partial<ChainEntrySetting>;
    const isRetired = isRetiredReference(provider, registry);
    const entryError =
      checkObject(entryLocated, entry, CHAIN_FIELDS) ??
      (isRetired ? undefined : checkChainProvider(entryLocated, provider, registry)) ??
      checkField(entryLocated, { field: "model", value: model, rule: CHAIN_MODEL_RULE }) ??
      (isRetired ? undefined : checkAutomaticModels(entryLocated, { provider, model }, registry));

    return entryError;
  });
  const firstError = entryErrors.find((error) => error !== undefined);

  return firstError;
}

// why: an entry without a model takes the provider's models, so a provider without any would be dropped from the chain with no trace
function checkAutomaticModels(
  located: Located,
  entry: Partial<ChainEntrySetting>,
  registry: ProviderRegistry,
): SettingsError | undefined {
  const models = registry.get(entry.provider ?? "")?.models ?? [];

  if (entry.model !== undefined || models.length > 0) {
    return undefined;
  }

  const noModels = {
    file: located.file,
    key: `${located.keyPath}.model`,
    reason: `provider ${entry.provider} lists no models, so this entry has none to take`,
    fix: `set "model" on this entry, or add model ids to the provider ${entry.provider}`,
  };

  return noModels;
}

function checkChainProvider(
  located: Located,
  provider: unknown,
  registry: ProviderRegistry,
): SettingsError | undefined {
  if (typeof provider === "string" && registry.has(provider)) {
    return undefined;
  }

  const unknownProvider = {
    file: located.file,
    key: `${located.keyPath}.provider`,
    reason: `found ${describeValue(provider)}, which is neither a preset nor an entry of "providers"`,
    fix: `use one of: ${[...registry.keys()].join(", ")}`,
  };

  return unknownProvider;
}

export type { SettingsSections };
export { validateSections };
