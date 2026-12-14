import type {
  KeySource,
  KeyStatus,
  ModelStatus,
  Provider,
  ProviderSetting,
  SettingsPage,
  UpstreamProtocol,
  VariableStatus,
} from "@/api/api.contract.ts";
import type { TextKey } from "@/i18n/text.en.ts";

type ProviderRowView = {
  id: string;
  label: string;
  tierLabel: TextKey;
  protocolLabel: TextKey;
  modelCount: number;
  variables: KeyFieldView[];
  isReady: boolean;
  isLocal: boolean;
  isEnabled: boolean;
  isCustom: boolean;
  isPaid: boolean;
  allowPaid: boolean;
  dailyRequestCap: number | undefined;
};

type KeyFieldView = {
  name: string;
  isSet: boolean;
  hint: string | undefined;
  sourceLabel: TextKey | undefined;
  hosts: string[];
  savedFor: string[];
  isUnbound: boolean;
};

type CustomProviderForm = {
  id: string;
  label: string;
  protocol: UpstreamProtocol;
  baseUrl: string;
  keyVariable: string;
  models: string;
  tier: "free" | "paid";
};

type PaidGuardForm = { allowPaid: boolean; dailyCap: string };

type ProviderPanel = "key" | "paid" | "details";

type OpenPanel = { providerId: string; panel: ProviderPanel };

type PaidSettingResult = { isOk: true; value: ProviderSetting[] } | { isOk: false };

type CustomProviderResult =
  | { isOk: true; value: ProviderSetting }
  | { isOk: false; field: keyof CustomProviderForm; isTaken: boolean };

const BASE_URL_VARIABLE = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const PROVIDER_ID = /^[a-z0-9][a-z0-9-]*$/;
const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HTTP_URL = /^https?:\/\/\S+$/;
const PROTOCOL_LABELS: Readonly<Record<UpstreamProtocol, TextKey>> = {
  "openai-chat": "providers.protocolOpenAi",
  "anthropic-messages": "providers.protocolAnthropic",
  "openai-responses": "providers.protocolOpenAiResponses",
};
const CHECK_TONES: Readonly<Record<KeyStatus, "success" | "destructive" | "warning">> = {
  ok: "success",
  rejected: "destructive",
  unreachable: "warning",
  missing: "warning",
  timeout: "warning",
  unverified: "warning",
};
const CHECK_TITLES: Readonly<Record<KeyStatus, TextKey>> = {
  ok: "providers.checkOk",
  rejected: "providers.checkRejected",
  unreachable: "providers.checkUnreachable",
  missing: "providers.checkMissing",
  timeout: "providers.checkTimeout",
  unverified: "providers.checkUnverified",
};
const SOURCE_LABELS: Readonly<Record<KeySource, TextKey>> = {
  vault: "providers.sourceVault",
  "env-file": "providers.sourceEnvFile",
  environment: "providers.sourceEnvironment",
};
const MODEL_LABELS: Readonly<Record<ModelStatus, TextKey>> = {
  listed: "providers.modelListed",
  absent: "providers.modelAbsent",
  unknown: "providers.modelUnknown",
};

function buildProviderRows(page: SettingsPage): ProviderRowView[] {
  const statuses = new Map(page.variables.map((entry) => [entry.name, entry]));
  const rows = page.providers.map((provider) => {
    const unbound = page.unbound[provider.id] ?? [];
    const variables = listProviderVariables(provider).map((name) => ({
      ...describeKeyField(name, statuses.get(name), page.storage),
      isUnbound: unbound.includes(name),
    }));
    const row: ProviderRowView = {
      id: provider.id,
      label: provider.label,
      tierLabel: describeTier(provider),
      protocolLabel: PROTOCOL_LABELS[provider.protocol],
      modelCount: provider.models.length,
      variables,
      isReady: isLocalProvider(provider)
        ? isProviderEnabled(provider)
        : variables.every((variable) => variable.isSet && !variable.isUnbound),
      isLocal: isLocalProvider(provider),
      isEnabled: isProviderEnabled(provider),
      isCustom: !page.presetIds.includes(provider.id),
      isPaid: provider.tier === "paid",
      allowPaid: provider.allowPaid === true,
      dailyRequestCap: provider.dailyRequestCap,
    };

    return row;
  });

  return rows;
}

// why: one panel is open on the whole page, so opening another closes it and asking for the open one again closes it (Providers UX SPEC)
function nextOpenPanel(
  current: OpenPanel | undefined,
  requested: OpenPanel,
): OpenPanel | undefined {
  const isSame = current?.providerId === requested.providerId && current.panel === requested.panel;
  const next = isSame ? undefined : requested;

  return next;
}

// why: without a keychain a key saved again stays in .env, so its label must not promise encryption
function describeKeyField(
  name: string,
  status: VariableStatus | undefined,
  storage: SettingsPage["storage"],
): Omit<KeyFieldView, "isUnbound"> {
  const isSet = status?.isSet ?? false;
  const source = isSet ? status?.source : undefined;
  const sourceLabel =
    source === undefined
      ? undefined
      : source === "env-file" && storage === "file"
        ? "providers.sourceEnvFilePlain"
        : SOURCE_LABELS[source];
  const field: Omit<KeyFieldView, "isUnbound"> = {
    name,
    isSet,
    hint: isSet ? status?.hint : undefined,
    sourceLabel,
    hosts: isSet ? (status?.hosts ?? []) : [],
    savedFor: isSet ? (status?.savedFor ?? []) : [],
  };

  return field;
}

function describeTier(provider: Provider): TextKey {
  const tierLabel: TextKey =
    provider.tier === "free"
      ? "providers.tierFree"
      : provider.allowPaid === true
        ? "providers.tierPaidAllowed"
        : "providers.tierPaid";

  return tierLabel;
}

// why: a base URL may carry {VARIABLE} parts, such as Cloudflare's account id, that live in .env next to the key
function listProviderVariables(provider: Provider): string[] {
  const fromUrl = [...provider.baseUrl.matchAll(BASE_URL_VARIABLE)].map((match) => match[1] ?? "");
  const fromKey = provider.keyVariable === undefined ? [] : [provider.keyVariable];
  const names = [...new Set([...fromKey, ...fromUrl])];

  return names;
}

// why: a provider without a key runs on this machine, and it answers only once activated with models (Ollama SPEC)
function isLocalProvider(provider: Provider): boolean {
  const isLocal = provider.keyVariable === undefined;

  return isLocal;
}

function isProviderEnabled(provider: Provider): boolean {
  const isEnabled =
    isLocalProvider(provider) && provider.enabled === true && provider.models.length > 0;

  return isEnabled;
}

function buildLocalSetting(
  overrides: readonly ProviderSetting[],
  providerId: string,
  isEnabled: boolean,
): ProviderSetting[] {
  const current = overrides.find((entry) => entry.id === providerId) ?? { id: providerId };
  const settings = addProviderSetting(overrides, { ...current, enabled: isEnabled });

  return settings;
}

// why: a custom id equal to a preset or another provider would silently merge over it in the registry
function buildCustomProvider(
  form: CustomProviderForm,
  takenIds: readonly string[],
): CustomProviderResult {
  if (takenIds.includes(form.id.trim())) {
    const taken: CustomProviderResult = { isOk: false, field: "id", isTaken: true };

    return taken;
  }

  const models = form.models
    .split(",")
    .map((model) => model.trim())
    .filter((model) => model !== "");
  const failedField: keyof CustomProviderForm | undefined = !PROVIDER_ID.test(form.id.trim())
    ? "id"
    : form.label.trim() === ""
      ? "label"
      : !HTTP_URL.test(form.baseUrl.trim())
        ? "baseUrl"
        : !VARIABLE_NAME.test(form.keyVariable.trim())
          ? "keyVariable"
          : models.length === 0
            ? "models"
            : undefined;

  if (failedField !== undefined) {
    const failed: CustomProviderResult = { isOk: false, field: failedField, isTaken: false };

    return failed;
  }

  const built: CustomProviderResult = {
    isOk: true,
    value: {
      id: form.id.trim(),
      label: form.label.trim(),
      protocol: form.protocol,
      baseUrl: form.baseUrl.trim(),
      keyVariable: form.keyVariable.trim(),
      models,
      tier: form.tier,
    },
  };

  return built;
}

function addProviderSetting(
  overrides: readonly ProviderSetting[],
  setting: ProviderSetting,
): ProviderSetting[] {
  const next = [...overrides.filter((entry) => entry.id !== setting.id), setting];

  return next;
}

const WHOLE_NUMBER = /^\d+$/;
const INVALID_CAP: PaidSettingResult = { isOk: false };

// why: the opt-in lives in the provider's override, next to any field the user already changed, and an empty cap means no cap
function buildPaidSetting(
  overrides: readonly ProviderSetting[],
  providerId: string,
  form: PaidGuardForm,
): PaidSettingResult {
  const capText = form.dailyCap.trim();
  const cap = capText === "" ? undefined : Number(capText);

  if (cap !== undefined && (!WHOLE_NUMBER.test(capText) || cap < 1)) {
    return INVALID_CAP;
  }

  const current = overrides.find((entry) => entry.id === providerId) ?? { id: providerId };
  const { dailyRequestCap: _previousCap, ...rest } = current;
  const setting: ProviderSetting = {
    ...rest,
    allowPaid: form.allowPaid,
    ...(cap === undefined ? {} : { dailyRequestCap: cap }),
  };
  const built: PaidSettingResult = { isOk: true, value: addProviderSetting(overrides, setting) };

  return built;
}

function removeProviderSetting(
  overrides: readonly ProviderSetting[],
  providerId: string,
): ProviderSetting[] {
  const next = overrides.filter((entry) => entry.id !== providerId);

  return next;
}

export type {
  CustomProviderForm,
  CustomProviderResult,
  KeyFieldView,
  OpenPanel,
  PaidGuardForm,
  ProviderPanel,
  ProviderRowView,
};
export {
  addProviderSetting,
  buildCustomProvider,
  buildLocalSetting,
  buildPaidSetting,
  buildProviderRows,
  CHECK_TITLES,
  CHECK_TONES,
  listProviderVariables,
  MODEL_LABELS,
  nextOpenPanel,
  removeProviderSetting,
};
