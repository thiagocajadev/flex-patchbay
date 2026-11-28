import { isRecord } from "./inbound.contract.ts";
import type { Provider } from "./provider.registry.ts";
import type { UpstreamTransport } from "./upstream.contract.ts";
import { joinUrl } from "./upstream.post.ts";

type DetectResult = { isOk: true; models: string[] } | { isOk: false; reason: string; fix: string };

type ChatFilter = (request: ChatFilterRequest) => Promise<string[]>;

type ChatFilterRequest = {
  provider: Provider;
  models: readonly string[];
  transport: UpstreamTransport;
  signal: AbortSignal;
};

const MODELS_PATH = "/models";
const DETECT_TIMEOUT_MS = 5000;
// why: each runtime has its own command to add a model, and the user needs the one for theirs
const INSTALL_FIXES: Readonly<Record<string, string>> = {
  ollama: "run ollama pull <model>, then click Update models",
};
const DEFAULT_INSTALL_FIX = "load a model in it, then click Update models";
const OLLAMA_SHOW_PATH = "/api/show";
const OPENAI_PATH_SUFFIX = /\/v1\/?$/;
const CHAT_CAPABILITY = "completion";
// why: Ollama's /v1/models also lists embedding models, which answer 400 to a chat; /api/show names each model's capabilities since Ollama 0.6.4
const CHAT_FILTERS: Readonly<Record<string, ChatFilter>> = { ollama: keepOllamaChatModels };

// why: a local runtime lists what is installed on GET /models, in its own order (most recent first for Ollama), and nothing is saved unless the list has at least one model (Ollama SPEC)
async function detectModels(
  provider: Provider,
  transport: UpstreamTransport,
  signal: AbortSignal,
): Promise<DetectResult> {
  const url = joinUrl(provider.baseUrl, MODELS_PATH);
  const host = new URL(provider.baseUrl).host;
  const answer = await fetchList(url, transport, signal);

  if (answer === undefined) {
    const silent = failDetect(
      `${provider.label} is not answering at ${host}`,
      `start ${provider.label}, then try again`,
    );

    return silent;
  }

  if (!answer.ok) {
    const refused = failDetect(
      `${provider.label} answered ${answer.status} at ${host}`,
      "check that it serves an OpenAI-compatible API, then try again",
    );

    return refused;
  }

  const models = readModelIds(await answer.json().catch(() => undefined));
  const filter = CHAT_FILTERS[provider.id];
  const chatModels =
    filter === undefined ? models : await filter({ provider, models, transport, signal });
  const found = judgeModels(provider, models, chatModels);

  return found;
}

function judgeModels(
  provider: Provider,
  models: readonly string[],
  chatModels: string[],
): DetectResult {
  const fix = INSTALL_FIXES[provider.id] ?? DEFAULT_INSTALL_FIX;

  if (models.length === 0) {
    const empty = failDetect(`${provider.label} has no model installed`, fix);

    return empty;
  }

  const found: DetectResult =
    chatModels.length === 0
      ? failDetect(`${provider.label} has no chat model installed, only embedding models`, fix)
      : { isOk: true, models: chatModels };

  return found;
}

// why: a model whose capabilities cannot be read stays, as before this filter, so an older Ollama loses nothing
async function keepOllamaChatModels(request: ChatFilterRequest): Promise<string[]> {
  const root = request.provider.baseUrl.replace(OPENAI_PATH_SUFFIX, "");
  const url = joinUrl(root, OLLAMA_SHOW_PATH);
  const verdicts = await Promise.all(
    request.models.map((model) => readCapabilities(url, model, request)),
  );
  const chatModels = request.models.filter((_, index) => {
    const capabilities = verdicts[index];
    const isChat = capabilities === undefined || capabilities.includes(CHAT_CAPABILITY);

    return isChat;
  });

  return chatModels;
}

async function readCapabilities(
  url: string,
  model: string,
  request: ChatFilterRequest,
): Promise<string[] | undefined> {
  try {
    const response = await request.transport.fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(DETECT_TIMEOUT_MS)]),
    });
    const body: unknown = response.ok ? await response.json().catch(() => undefined) : undefined;
    const listed =
      isRecord(body) && Array.isArray(body.capabilities) ? body.capabilities : undefined;
    const capabilities = listed?.filter((entry): entry is string => typeof entry === "string");

    return capabilities;
  } catch {
    return undefined;
  }
}

async function fetchList(
  url: string,
  transport: UpstreamTransport,
  signal: AbortSignal,
): Promise<Response | undefined> {
  try {
    const response = await transport.fetch(url, {
      method: "GET",
      signal: AbortSignal.any([signal, AbortSignal.timeout(DETECT_TIMEOUT_MS)]),
    });

    return response;
  } catch {
    return undefined;
  }
}

function readModelIds(body: unknown): string[] {
  const data = isRecord(body) && Array.isArray(body.data) ? body.data : [];
  const ids = data.flatMap((entry) =>
    isRecord(entry) && typeof entry.id === "string" && entry.id.trim() !== "" ? [entry.id] : [],
  );
  const unique = [...new Set(ids)];

  return unique;
}

function failDetect(reason: string, fix: string): DetectResult {
  const failed: DetectResult = { isOk: false, reason, fix };

  return failed;
}

export type { DetectResult };
export { detectModels };
