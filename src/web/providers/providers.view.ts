import type {
  KeyStatus,
  ModelStatus,
  Provider,
  ProviderSetting,
  SettingsPage,
  UpstreamProtocol,
} from "@/api/api.contract.ts";
import type { TextKey } from "@/i18n/text.en.ts";

type ProviderRowView = {
  id: string;
  label: string;
  tierLabel: TextKey;
  protocolLabel: TextKey;
  modelCount: number;
  variables: { name: string; isSet: boolean }[];
  isReady: boolean;
  isCustom: boolean;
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
};
const CHECK_TONES: Readonly<Record<KeyStatus, "success" | "destructive" | "warning">> = {
  ok: "success",
  rejected: "destructive",
  unreachable: "warning",
  missing: "warning",
};
const CHECK_TITLES: Readonly<Record<KeyStatus, TextKey>> = {
  ok: "providers.checkOk",
  rejected: "providers.checkRejected",
  unreachable: "providers.checkUnreachable",
  missing: "providers.checkMissing",
};
const MODEL_LABELS: Readonly<Record<ModelStatus, TextKey>> = {
  listed: "providers.modelListed",
  absent: "providers.modelAbsent",
  unknown: "providers.modelUnknown",
};

function buildProviderRows(page: SettingsPage): ProviderRowView[] {
  const setNames = new Set(
    page.variables.filter((entry) => entry.isSet).map((entry) => entry.name),
  );
  const rows = page.providers.map((provider) => {
    const variables = listProviderVariables(provider).map((name) => ({
      name,
      isSet: setNames.has(name),
    }));
    const row: ProviderRowView = {
      id: provider.id,
      label: provider.label,
      tierLabel: provider.tier === "free" ? "providers.tierFree" : "providers.tierPaid",
      protocolLabel: PROTOCOL_LABELS[provider.protocol],
      modelCount: provider.models.length,
      variables,
      isReady: variables.every((variable) => variable.isSet),
      isCustom: !page.presetIds.includes(provider.id),
    };

    return row;
  });

  return rows;
}

// why: a base URL may carry {VARIABLE} parts, such as Cloudflare's account id, that live in .env next to the key
function listProviderVariables(provider: Provider): string[] {
  const fromUrl = [...provider.baseUrl.matchAll(BASE_URL_VARIABLE)].map((match) => match[1] ?? "");
  const names = [...new Set([provider.keyVariable, ...fromUrl])];

  return names;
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

function removeProviderSetting(
  overrides: readonly ProviderSetting[],
  providerId: string,
): ProviderSetting[] {
  const next = overrides.filter((entry) => entry.id !== providerId);

  return next;
}

export type { CustomProviderForm, CustomProviderResult, ProviderRowView };
export {
  addProviderSetting,
  buildCustomProvider,
  buildProviderRows,
  CHECK_TITLES,
  CHECK_TONES,
  listProviderVariables,
  MODEL_LABELS,
  removeProviderSetting,
};
