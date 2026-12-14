import type { UpstreamProtocol } from "./conversation.contract.ts";
import {
  describeHost,
  isBound,
  type KeyRing,
  listBoundOrigins,
  readOrigin,
} from "./key.binding.ts";

type ProviderTier = "free" | "paid";

type Provider = {
  id: string;
  label: string;
  protocol: UpstreamProtocol;
  baseUrl: string;
  keyVariable?: string;
  models: string[];
  tier: ProviderTier;
  allowPaid?: boolean;
  dailyRequestCap?: number;
  enabled?: boolean;
};

type ProviderSetting = Partial<Omit<Provider, "id">> & { id: string };

type ProviderRegistry = ReadonlyMap<string, Provider>;

type IncompleteProvider = { index: number; id: string; missing: (keyof Provider)[] };

type RegistryResult =
  | { isOk: true; value: ProviderRegistry }
  | { isOk: false; error: IncompleteProvider };

type Connection = { baseUrl: string; apiKey: string };

type InactiveReason = "off" | "no-models";

type UnboundKey = { variable: string; origin: string; savedFor: string[] };

type ConnectionResult =
  | { isOk: true; value: Connection }
  | {
      isOk: false;
      missingVariables: string[];
      inactive?: InactiveReason;
      unbound?: UnboundKey;
    };

const PROVIDER_FIELDS: readonly (keyof Provider)[] = [
  "id",
  "label",
  "protocol",
  "baseUrl",
  "models",
  "tier",
];
// why: a paid provider answers only after the settings opt in, optionally under a daily request cap (Epic 6 SPEC)
const PAID_GUARD_FIELDS: readonly (keyof Provider)[] = ["allowPaid", "dailyRequestCap"];
const BASE_URL_VARIABLE = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

// why: a base URL follows its protocol's SDK, so Anthropic's has no "/v1" (sources: learned.md)
// why: a free model stays only if it answers an agent-sized request with a tool call; on 2026-11-27 NIM z-ai/glm-5.3-flash sent no headers for 128 s or more, OpenRouter google/gemma-4-31b-it:free and Z.ai glm-4.6v-flash answered 429 every time, gemini-3.8-flash failed 5 of 7 tries with 503 or no answer in 150 s, and Cloudflare granite-4.0-h-micro sent its tool arguments as a JSON string inside a string at agent size (docs/wire-contracts.md)
const PROVIDER_PRESETS: readonly Provider[] = [
  // why: Super VL leads, since NVIDIA reports it above 3 Ultra on SWE-bench Pro with 4.6x fewer active parameters (arxiv.org/abs/2610.38095), and it answered an agent-sized tool call in 1.3 s against Ultra's 2.4 s (docs/wire-contracts.md, 2026-12-10)
  {
    id: "nvidia-nim",
    label: "NVIDIA NIM",
    protocol: "openai-chat",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    keyVariable: "NVIDIA_API_KEY",
    models: [
      "nvidia/nemotron-3.5-super-vl-120b-a12b",
      "nvidia/nemotron-3-ultra-550b-a55b",
      "nvidia/nemotron-3.5-lightning-30b-a3b",
      "moonshotai/kimi-k3.1-pro",
      "minimaxai/minimax-m3.1-flash",
      "nvidia/nemotron-3.5-bolt-e4b",
    ],
    tier: "free",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    protocol: "openai-chat",
    baseUrl: "https://openrouter.ai/api/v1",
    keyVariable: "OPENROUTER_API_KEY",
    models: [
      "nvidia/nemotron-3.5-super-vl:free",
      "nvidia/nemotron-3-ultra-550b-a55b:free",
      "nvidia/nemotron-3.5-lightning:free",
    ],
    tier: "free",
  },
  {
    id: "mistral",
    label: "Mistral",
    protocol: "openai-chat",
    baseUrl: "https://api.mistral.ai/v1",
    keyVariable: "MISTRAL_API_KEY",
    models: ["mistral-large-4", "mistral-small-2603"],
    tier: "paid",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    protocol: "openai-chat",
    baseUrl: "https://api.cerebras.ai/v1",
    keyVariable: "CEREBRAS_API_KEY",
    models: ["gpt-oss-120b", "qwen-3.8-27b"],
    tier: "paid",
  },
  {
    id: "cloudflare",
    label: "Cloudflare Workers AI",
    protocol: "openai-chat",
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1",
    keyVariable: "CLOUDFLARE_API_KEY",
    models: ["@cf/zai-org/glm-4.7-flash"],
    tier: "free",
  },
  {
    id: "google",
    label: "Google AI Studio",
    protocol: "openai-chat",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyVariable: "GEMINI_API_KEY",
    models: ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen"],
    tier: "free",
  },
  // why: only the Flash models are free on the API, and GLM-5.3-Flash is paid (docs.z.ai/guides/overview/pricing, 2026-11-26); the lowercase ids follow the paid models' pattern and await a live check
  {
    id: "zai",
    label: "Z.ai",
    protocol: "openai-chat",
    baseUrl: "https://api.z.ai/api/paas/v4",
    keyVariable: "ZAI_API_KEY",
    models: ["glm-4.7-flash", "glm-4.5-flash"],
    tier: "free",
  },
  // why: the paid Gemini models need a project with billing; the same key reaches them, so this preset shares GEMINI_API_KEY with the free one (aistudio.google.com/docs/pricing and /billing, 2026-11-26)
  {
    id: "google-paid",
    label: "Google AI Studio (paid)",
    protocol: "openai-chat",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyVariable: "GEMINI_API_KEY",
    models: ["gemini-4-neon", "gemini-4-carbon", "gemini-4-argon", "gemini-3.1-pro-preview"],
    tier: "paid",
  },
  // why: the everyday model leads so a paid fallback costs less; OpenAI refuses tools with reasoning on Chat Completions for these models, so the preset speaks the Responses API (Status, 2026-11-28); gpt-6.1-terra and gpt-6-luna stay out until checked live
  {
    id: "openai",
    label: "OpenAI (ChatGPT)",
    protocol: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    keyVariable: "OPENAI_API_KEY",
    models: ["gpt-6.2-sol", "gpt-6.2-astra"],
    tier: "paid",
  },
  // why: the v1 route needs no api-version and takes the key as a bearer token; the model is a deployment name, which Azure defaults to the model name (learn.microsoft.com/en-us/azure/foundry/openai/api-version-lifecycle)
  {
    id: "azure-openai",
    label: "Microsoft Azure OpenAI",
    protocol: "openai-chat",
    baseUrl: "https://{AZURE_OPENAI_RESOURCE}.openai.azure.com/openai/v1",
    keyVariable: "AZURE_OPENAI_API_KEY",
    models: ["gpt-6.2-sol", "gpt-6.2-astra"],
    tier: "paid",
  },
  // why: a local runtime needs no key; it answers once the user activates it and its installed models are read (developer, 2026-11-26)
  {
    id: "ollama",
    label: "Ollama (local)",
    protocol: "openai-chat",
    baseUrl: "http://127.0.0.1:11434/v1",
    models: [],
    tier: "free",
  },
  // why: DeepSeek keeps thinking on and refuses a tool turn whose reasoning is not sent back; its Anthropic endpoint carries reasoning as thinking blocks, which the OpenAI endpoint has no field for (api-docs.deepseek.com/guides/thinking_mode and /guides/anthropic_api, 2026-11-27)
  {
    id: "deepseek",
    label: "DeepSeek",
    protocol: "anthropic-messages",
    baseUrl: "https://api.deepseek.com/anthropic",
    keyVariable: "DEEPSEEK_API_KEY",
    models: ["deepseek-flash", "deepseek-v4-pro"],
    tier: "paid",
  },
  // why: Kimi K3.1 Pro always thinks and asks for the assistant message back unchanged, so it goes through the Anthropic endpoint like DeepSeek (platform.kimi.ai/docs/api/overview and /guide/kimi-k3-1-pro-quickstart, 2026-11-27)
  {
    id: "moonshot",
    label: "Moonshot (Kimi)",
    protocol: "anthropic-messages",
    baseUrl: "https://api.moonshot.ai/anthropic",
    keyVariable: "MOONSHOT_API_KEY",
    models: ["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"],
    tier: "paid",
  },
  // why: xAI retired its Anthropic endpoint and marks Chat Completions deprecated in favor of Responses, which no upstream here speaks yet; Chat Completions still answers (docs.x.ai/developers/model-capabilities/legacy/chat-completions, 2026-11-27)
  {
    id: "xai",
    label: "xAI (Grok)",
    protocol: "openai-chat",
    baseUrl: "https://api.x.ai/v1",
    keyVariable: "XAI_API_KEY",
    models: ["grok-4.7", "grok-4.3"],
    tier: "paid",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    protocol: "anthropic-messages",
    baseUrl: "https://api.anthropic.com",
    keyVariable: "ANTHROPIC_API_KEY",
    models: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
    tier: "paid",
  },
];

const PRESET_ORIGINS: ReadonlyMap<string, ReadonlySet<string>> = mapPresetOrigins(PROVIDER_PRESETS);

function mapPresetOrigins(presets: readonly Provider[]): ReadonlyMap<string, ReadonlySet<string>> {
  const origins = new Map<string, Set<string>>();

  for (const preset of presets) {
    for (const variable of listNeededVariables(preset)) {
      const known = origins.get(variable) ?? new Set<string>();

      known.add(readOrigin(preset.baseUrl));
      origins.set(variable, known);
    }
  }

  return origins;
}

function buildProviderRegistry(settings: readonly ProviderSetting[]): RegistryResult {
  const providers = new Map(PROVIDER_PRESETS.map((preset) => [preset.id, preset]));

  for (const [index, setting] of settings.entries()) {
    const merged = { ...providers.get(setting.id), ...definedFields(setting) };
    const missing = PROVIDER_FIELDS.filter((field) => merged[field] === undefined);

    if (missing.length > 0) {
      const incomplete: RegistryResult = {
        isOk: false,
        error: { index, id: setting.id, missing },
      };

      return incomplete;
    }

    providers.set(setting.id, merged as Provider);
  }

  const registry: RegistryResult = { isOk: true, value: providers };

  return registry;
}

function definedFields(setting: ProviderSetting): ProviderSetting {
  const entries = Object.entries(setting).filter(([, value]) => value !== undefined);
  const defined = Object.fromEntries(entries) as ProviderSetting;

  return defined;
}

// why: a key and a {VARIABLE} value reach only the host they were saved for, so an override that moves a preset, a placeholder that names a key, or a custom provider that names any variable sends nothing anywhere else (key binding SPEC)
function resolveConnection(provider: Provider, ring: KeyRing): ConnectionResult {
  const neededVariables = listNeededVariables(provider);
  const missingVariables = neededVariables.filter((variable) => !hasValue(ring.values, variable));

  if (missingVariables.length > 0) {
    const missing: ConnectionResult = { isOk: false, missingVariables };

    return missing;
  }

  const unbound = findUnboundKey(provider, ring);

  if (unbound !== undefined) {
    const refused: ConnectionResult = { isOk: false, missingVariables: [], unbound };

    return refused;
  }

  const inactive = describeInactive(provider);

  if (inactive !== undefined) {
    const off: ConnectionResult = { isOk: false, missingVariables: [], inactive };

    return off;
  }

  const connection: ConnectionResult = {
    isOk: true,
    value: {
      baseUrl: fillBaseUrl(provider, ring.values),
      apiKey: provider.keyVariable === undefined ? "" : (ring.values[provider.keyVariable] ?? ""),
    },
  };

  return connection;
}

function listNeededVariables(provider: Provider): string[] {
  const placeholders = [...provider.baseUrl.matchAll(BASE_URL_VARIABLE)].map(
    (match) => match[1] ?? "",
  );
  const needed = [
    ...new Set([
      ...(provider.keyVariable === undefined ? [] : [provider.keyVariable]),
      ...placeholders,
    ]),
  ];

  return needed;
}

// why: a preset's own variables go to its own host as written in code; any other pair needs a binding made with the value, and a host built from a {VARIABLE} is compared once filled, so changing that variable cannot carry a bound key away
function findUnboundKey(provider: Provider, ring: KeyRing): UnboundKey | undefined {
  const [variable] = listUnboundVariables(provider, ring);

  if (variable === undefined) {
    return undefined;
  }

  const origin = readOrigin(fillBaseUrl(provider, ring.values));
  const unbound: UnboundKey = { variable, origin, savedFor: listSavedOrigins(variable, ring) };

  return unbound;
}

// why: where a key may go now: its presets' hosts, and each host a binding made with its current value names; a binding of an older value no longer counts
function listSavedOrigins(variable: string, ring: KeyRing): string[] {
  const value = ring.values[variable] ?? "";
  const bound = listBoundOrigins(ring.bindings, variable).filter((origin) =>
    isBound({ variable, origin, value }, ring.bindings),
  );
  const saved = [...new Set([...(PRESET_ORIGINS.get(variable) ?? []), ...bound])];

  return saved;
}

function listUnboundVariables(provider: Provider, ring: KeyRing): string[] {
  const template = readOrigin(provider.baseUrl);
  const origin = readOrigin(fillBaseUrl(provider, ring.values));
  const unbound = listNeededVariables(provider).filter(
    (variable) =>
      hasValue(ring.values, variable) &&
      PRESET_ORIGINS.get(variable)?.has(template) !== true &&
      !isBound({ variable, origin, value: ring.values[variable] ?? "" }, ring.bindings),
  );

  return unbound;
}

function fillBaseUrl(provider: Provider, values: Readonly<Record<string, string>>): string {
  const filled = provider.baseUrl.replace(BASE_URL_VARIABLE, (_, variable: string) =>
    encodeURIComponent(values[variable] ?? ""),
  );

  return filled;
}

// why: a provider without a key is ready only after the user activates it and its models are known, so it never shows up where nothing answers
function describeInactive(provider: Provider): InactiveReason | undefined {
  if (provider.keyVariable !== undefined) {
    return undefined;
  }

  const inactive: InactiveReason | undefined =
    provider.enabled !== true ? "off" : provider.models.length === 0 ? "no-models" : undefined;

  return inactive;
}

// why: a provider is not ready either for a missing variable or, without a key, for being off or having no models, and each needs its own fix
function describeNotReady(
  provider: Provider,
  connection: Extract<ConnectionResult, { isOk: false }>,
): string {
  if (connection.unbound !== undefined) {
    const unbound = describeUnbound(connection.unbound);

    return unbound;
  }

  const described =
    connection.inactive === "off"
      ? `${provider.label} is off; activate it on Providers`
      : connection.inactive === "no-models"
        ? `${provider.label} has no models; click Update models on Providers`
        : `${connection.missingVariables.join(" and ")} is not set`;

  return described;
}

function describeUnbound(unbound: UnboundKey): string {
  const savedFor = unbound.savedFor.map(describeHost).join(" and ");
  const target = describeHost(unbound.origin);
  const described =
    savedFor === ""
      ? `${unbound.variable} was not saved for ${target}; save it again on Providers to use it there`
      : `${unbound.variable} was saved for ${savedFor}; save it again on Providers to use it with ${target}`;

  return described;
}

function hasValue(keys: Readonly<Record<string, string>>, variable: string): boolean {
  const value = keys[variable];
  const isPresent = value !== undefined && value.trim() !== "";

  return isPresent;
}

export type {
  Connection,
  ConnectionResult,
  InactiveReason,
  IncompleteProvider,
  Provider,
  ProviderRegistry,
  ProviderSetting,
  ProviderTier,
  RegistryResult,
  UnboundKey,
};
export {
  BASE_URL_VARIABLE,
  buildProviderRegistry,
  describeNotReady,
  fillBaseUrl,
  listNeededVariables,
  listSavedOrigins,
  listUnboundVariables,
  PAID_GUARD_FIELDS,
  PRESET_ORIGINS,
  PROVIDER_FIELDS,
  PROVIDER_PRESETS,
  resolveConnection,
};
