import type { ConversationRequest, UpstreamProtocol } from "./conversation.contract.ts";
import { classifyFailure } from "./fallback.policy.ts";
import { readPath, readString } from "./json.read.ts";
import {
  type Connection,
  type Provider,
  type ProviderRegistry,
  resolveConnection,
} from "./provider.registry.ts";
import { ANTHROPIC_VERSION, sendAnthropicMessages } from "./upstream.anthropic.ts";
import type {
  StreamEntry,
  UpstreamClient,
  UpstreamError,
  UpstreamTransport,
} from "./upstream.contract.ts";
import { type FailureContext, failureFromBrokenStream } from "./upstream.failure.ts";
import { sendOpenAiChat } from "./upstream.openai.ts";
import { joinUrl, requestUpstream } from "./upstream.post.ts";

type KeyStatus = "missing" | "ok" | "rejected" | "unreachable";

type ModelStatus = "listed" | "absent" | "unknown";

type ModelCheck = { id: string; status: ModelStatus };

type ProviderCheck = { provider: string; key: KeyStatus; models: ModelCheck[]; detail?: string };

type CheckOptions = { transport: UpstreamTransport; signal: AbortSignal };

type CheckStrategy = "models" | "chat" | "key-endpoint";

type CheckTarget = { provider: Provider; connection: Connection; options: CheckOptions };

type ModelList = { isOk: true; ids: ReadonlySet<string> } | ({ isOk: false } & UpstreamError);

const OPENAI_MODELS_PATH = "/models";
const ANTHROPIC_MODELS_PATH = "/v1/models?limit=1000";
const OPENROUTER_KEY_PATH = "/key";
const GOOGLE_MODEL_PREFIX = "models/";
const PROBE_TEXT = "ping";
const PROBE_OUTPUT_TOKENS = 1;
const MISSING_ENDPOINT_STATUSES: ReadonlySet<number> = new Set([404, 405]);
const MALFORMED_LIST_CODE = "MODELS_MALFORMED";

// why: NVIDIA's and OpenRouter's lists are public, and Cloudflare has none (docs/wire-contracts.md)
const CHECK_STRATEGIES: ReadonlyMap<string, CheckStrategy> = new Map<string, CheckStrategy>([
  ["nvidia-nim", "chat"],
  ["cloudflare", "chat"],
  ["openrouter", "key-endpoint"],
]);

const UPSTREAM_CLIENTS: Readonly<Record<UpstreamProtocol, UpstreamClient>> = {
  "openai-chat": sendOpenAiChat,
  "anthropic-messages": sendAnthropicMessages,
};

async function checkProviders(
  registry: ProviderRegistry,
  keys: Readonly<Record<string, string>>,
  options: CheckOptions,
): Promise<ProviderCheck[]> {
  const checks = await Promise.all(
    [...registry.values()].map((provider) => checkProvider(provider, keys, options)),
  );

  return checks;
}

async function checkProvider(
  provider: Provider,
  keys: Readonly<Record<string, string>>,
  options: CheckOptions,
): Promise<ProviderCheck> {
  const connection = resolveConnection(provider, keys);

  if (!connection.isOk) {
    const missing: ProviderCheck = {
      provider: provider.id,
      key: "missing",
      models: markModels(provider.models, "unknown"),
      detail: `${connection.missingVariables.join(", ")} not set in .env`,
    };

    return missing;
  }

  const target: CheckTarget = { provider, connection: connection.value, options };
  const strategy = CHECK_STRATEGIES.get(provider.id) ?? "models";
  const checked = await checkByStrategy(strategy, target);

  return checked;
}

async function checkByStrategy(
  strategy: CheckStrategy,
  target: CheckTarget,
): Promise<ProviderCheck> {
  if (strategy === "chat") {
    const chat = await checkByChat(target);

    return chat;
  }

  if (strategy === "key-endpoint") {
    const keyEndpoint = await checkByKeyEndpoint(target);

    return keyEndpoint;
  }

  const listed = await fetchModelList(target, modelsPath(target.provider));
  const isMissingEndpoint =
    !listed.isOk &&
    listed.failure.kind === "http" &&
    MISSING_ENDPOINT_STATUSES.has(listed.failure.status);

  if (isMissingEndpoint) {
    const chat = await checkByChat(target);

    return chat;
  }

  const checked = reportModelList(target.provider, listed);

  return checked;
}

function modelsPath(provider: Provider): string {
  const path =
    provider.protocol === "anthropic-messages" ? ANTHROPIC_MODELS_PATH : OPENAI_MODELS_PATH;

  return path;
}

async function checkByKeyEndpoint(target: CheckTarget): Promise<ProviderCheck> {
  const keyAnswer = await requestUpstream(
    {
      url: joinUrl(target.connection.baseUrl, OPENROUTER_KEY_PATH),
      init: { method: "GET", headers: authHeaders(target) },
      signal: target.options.signal,
    },
    target.options.transport,
    failureContext(target),
  );

  if (!keyAnswer.isOk) {
    const refused = reportFailure(target.provider, keyAnswer);

    return refused;
  }

  const listed = await fetchModelList(target, OPENAI_MODELS_PATH);
  const models = listed.isOk
    ? markListed(target.provider.models, listed.ids)
    : markModels(target.provider.models, "unknown");
  const accepted: ProviderCheck = { provider: target.provider.id, key: "ok", models };

  return accepted;
}

async function fetchModelList(target: CheckTarget, path: string): Promise<ModelList> {
  const answer = await requestUpstream(
    {
      url: joinUrl(target.connection.baseUrl, path),
      init: { method: "GET", headers: authHeaders(target) },
      signal: target.options.signal,
    },
    target.options.transport,
    failureContext(target),
  );

  if (!answer.isOk) {
    return answer;
  }

  const body: unknown = await answer.response.json().catch(() => undefined);
  const entries = readPath(body, ["data"]);

  const hasValidEntries =
    Array.isArray(entries) && entries.every((entry) => readString(entry, ["id"]) !== undefined);

  if (!hasValidEntries) {
    const failed: ModelList = {
      isOk: false,
      ...failureFromBrokenStream(
        MALFORMED_LIST_CODE,
        "the model list was malformed",
        failureContext(target),
      ),
    };

    return failed;
  }

  const list: ModelList = { isOk: true, ids: readModelIds(entries) };

  return list;
}

// why: Google prefixes ids with "models/", and Mistral answers to aliases too
function readModelIds(models: readonly unknown[]): Set<string> {
  const ids = models.flatMap((model) => {
    const id = readString(model, ["id"]);
    const aliases = readPath(model, ["aliases"]);
    const names = [id, ...(Array.isArray(aliases) ? aliases : [])].filter(
      (name): name is string => typeof name === "string",
    );

    return names.map((name) =>
      name.startsWith(GOOGLE_MODEL_PREFIX) ? name.slice(GOOGLE_MODEL_PREFIX.length) : name,
    );
  });
  const idSet = new Set(ids);

  return idSet;
}

function reportModelList(provider: Provider, listed: ModelList): ProviderCheck {
  if (!listed.isOk) {
    const failed = reportFailure(provider, listed);

    return failed;
  }

  const accepted: ProviderCheck = {
    provider: provider.id,
    key: "ok",
    models: markListed(provider.models, listed.ids),
  };

  return accepted;
}

async function checkByChat(target: CheckTarget): Promise<ProviderCheck> {
  const [probedModel, ...otherModels] = target.provider.models;
  const request: ConversationRequest = {
    model: probedModel ?? "",
    messages: [{ role: "user", content: [{ type: "text", text: PROBE_TEXT }] }],
    maxOutputTokens: PROBE_OUTPUT_TOKENS,
    stream: true,
  };
  const client = UPSTREAM_CLIENTS[target.provider.protocol];
  const result = await client(
    {
      provider: target.provider,
      connection: target.connection,
      request,
      signal: target.options.signal,
    },
    target.options.transport,
  );
  const failure = result.isOk ? await firstStreamFailure(result.events) : result;

  if (failure === undefined) {
    const answered: ProviderCheck = {
      provider: target.provider.id,
      key: "ok",
      models: [
        ...markModels(probedModel === undefined ? [] : [probedModel], "listed"),
        ...markModels(otherModels, "unknown"),
      ],
    };

    return answered;
  }

  const reported = reportChatFailure(target.provider, failure, probedModel);

  return reported;
}

async function firstStreamFailure(
  events: AsyncIterable<StreamEntry>,
): Promise<UpstreamError | undefined> {
  for await (const entry of events) {
    if (!entry.isOk) {
      const failed: UpstreamError = { failure: entry.failure, detail: entry.detail };

      return failed;
    }
  }

  return undefined;
}

// why: a 404 on the probe means the key passed and only the probed model is missing
function reportChatFailure(
  provider: Provider,
  failure: UpstreamError,
  probedModel: string | undefined,
): ProviderCheck {
  if (classifyFailure(failure.failure) !== "model_not_found") {
    const failed = reportFailure(provider, failure);

    return failed;
  }

  const modelMissing: ProviderCheck = {
    provider: provider.id,
    key: "ok",
    models: provider.models.map((id) => ({
      id,
      status: id === probedModel ? "absent" : "unknown",
    })),
    detail: failure.detail,
  };

  return modelMissing;
}

function reportFailure(provider: Provider, error: UpstreamError): ProviderCheck {
  const isRejected = classifyFailure(error.failure) === "auth";
  const failed: ProviderCheck = {
    provider: provider.id,
    key: isRejected ? "rejected" : "unreachable",
    models: markModels(provider.models, "unknown"),
    detail: error.detail,
  };

  return failed;
}

function markListed(models: readonly string[], ids: ReadonlySet<string>): ModelCheck[] {
  const marked: ModelCheck[] = models.map((id) => ({
    id,
    status: ids.has(id) ? "listed" : "absent",
  }));

  return marked;
}

function markModels(models: readonly string[], status: ModelStatus): ModelCheck[] {
  const marked: ModelCheck[] = models.map((id) => ({ id, status }));

  return marked;
}

function authHeaders(target: CheckTarget): Record<string, string> {
  const apiKey = target.connection.apiKey;
  const headers: Record<string, string> =
    target.provider.protocol === "anthropic-messages"
      ? { "x-api-key": apiKey, "anthropic-version": ANTHROPIC_VERSION }
      : { authorization: `Bearer ${apiKey}` };

  return headers;
}

function failureContext(target: CheckTarget): FailureContext {
  const context: FailureContext = {
    providerLabel: target.provider.label,
    secrets: [target.connection.apiKey],
  };

  return context;
}

export type { CheckOptions, KeyStatus, ModelCheck, ModelStatus, ProviderCheck };
export { checkProviders };
