import { isRecord } from "./inbound.contract.ts";
import type { Provider } from "./provider.registry.ts";
import type { UpstreamTransport } from "./upstream.contract.ts";
import { joinUrl } from "./upstream.post.ts";

type DetectResult = { isOk: true; models: string[] } | { isOk: false; reason: string; fix: string };

const MODELS_PATH = "/models";
const DETECT_TIMEOUT_MS = 5000;
// why: each runtime has its own command to add a model, and the user needs the one for theirs
const INSTALL_FIXES: Readonly<Record<string, string>> = {
  ollama: "run ollama pull <model>, then click Update models",
};
const DEFAULT_INSTALL_FIX = "load a model in it, then click Update models";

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
  const found: DetectResult =
    models.length === 0
      ? failDetect(
          `${provider.label} has no model installed`,
          INSTALL_FIXES[provider.id] ?? DEFAULT_INSTALL_FIX,
        )
      : { isOk: true, models };

  return found;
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
