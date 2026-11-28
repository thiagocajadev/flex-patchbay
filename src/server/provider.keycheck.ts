import type { UpstreamProtocol } from "./conversation.contract.ts";
import { classifyFailure } from "./fallback.policy.ts";
import type { Connection, Provider } from "./provider.registry.ts";
import type { UpstreamError, UpstreamTransport } from "./upstream.contract.ts";
import type { FailureContext } from "./upstream.failure.ts";
import { joinUrl, type ResponseResult, requestUpstream } from "./upstream.post.ts";

type KeyProof =
  | { verdict: "proven" }
  | { verdict: "failed"; error: UpstreamError }
  | { verdict: "unproven"; detail: string };

type KeyProofRequest = {
  provider: Provider;
  connection: Connection;
  listPath: string;
  listedIds: ReadonlySet<string>;
  keyHeaders: Readonly<Record<string, string>>;
  anonymousHeaders: Readonly<Record<string, string>>;
  transport: UpstreamTransport;
  signal: AbortSignal;
  context: FailureContext;
};

const CHAT_PATHS: Readonly<Record<UpstreamProtocol, string>> = {
  "openai-chat": "/chat/completions",
  "anthropic-messages": "/v1/messages",
  "openai-responses": "/responses",
};
const KEY_REFUSED_STATUSES: ReadonlySet<number> = new Set([401, 403]);
// why: an empty messages list fails validation, so the provider answers without running a model
const BODY_REFUSED_STATUSES: ReadonlySet<number> = new Set([400, 422]);
const STATUS_NOT_FOUND = 404;

// why: a list that answers without the key proves nothing, as NVIDIA's does (fix of 2026-11-25)
async function proveKeyBeyondList(request: KeyProofRequest): Promise<KeyProof> {
  const anonymousList = await sendRequest(request, {
    path: request.listPath,
    init: { method: "GET", headers: { ...request.anonymousHeaders } },
  });

  if (isRefusedForKey(anonymousList)) {
    const proven: KeyProof = { verdict: "proven" };

    return proven;
  }

  if (!anonymousList.isOk && isCheckStopped(anonymousList)) {
    const stopped: KeyProof = { verdict: "failed", error: anonymousList };

    return stopped;
  }

  const proof = await proveKeyWithEmptyChat(request);

  return proof;
}

async function proveKeyWithEmptyChat(request: KeyProofRequest): Promise<KeyProof> {
  const model = pickListedModel(request.provider, request.listedIds);
  const keyed = await sendEmptyChat(request, request.keyHeaders, model);

  if (keyed.isOk) {
    const accepted: KeyProof = { verdict: "proven" };

    return accepted;
  }

  if (!isBodyRefused(keyed)) {
    const settled = judgeKeyedFailure(request.provider, keyed, model);

    return settled;
  }

  const anonymous = await sendEmptyChat(request, request.anonymousHeaders, model);
  const proof = judgeAnonymousChat(request.provider, anonymous);

  return proof;
}

// why: NVIDIA checks the model before the key, so a 404 says nothing about the key
function judgeKeyedFailure(provider: Provider, keyed: UpstreamError, model: string): KeyProof {
  const isModelMissing = keyed.failure.kind === "http" && keyed.failure.status === STATUS_NOT_FOUND;

  if (isModelMissing) {
    const unproven: KeyProof = {
      verdict: "unproven",
      detail: `${provider.label} listed ${model} but did not accept a chat request for it, so the key was not checked`,
    };

    return unproven;
  }

  const failed: KeyProof = { verdict: "failed", error: keyed };

  return failed;
}

// why: a provider that refuses the empty body before it reads the key answers the same with no key at all
function judgeAnonymousChat(provider: Provider, anonymous: ResponseResult): KeyProof {
  if (isRefusedForKey(anonymous)) {
    const proven: KeyProof = { verdict: "proven" };

    return proven;
  }

  if (!anonymous.isOk && isCheckStopped(anonymous)) {
    const stopped: KeyProof = { verdict: "failed", error: anonymous };

    return stopped;
  }

  const unproven: KeyProof = {
    verdict: "unproven",
    detail: `${provider.label} answers the same with or without a key, so the key was not checked`,
  };

  return unproven;
}

function sendEmptyChat(
  request: KeyProofRequest,
  headers: Readonly<Record<string, string>>,
  model: string,
): Promise<ResponseResult> {
  const sent = sendRequest(request, {
    path: CHAT_PATHS[request.provider.protocol],
    init: {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ model, messages: [], max_tokens: 1 }),
    },
  });

  return sent;
}

function sendRequest(
  request: KeyProofRequest,
  call: { path: string; init: RequestInit },
): Promise<ResponseResult> {
  const sent = requestUpstream(
    {
      url: joinUrl(request.connection.baseUrl, call.path),
      init: call.init,
      signal: request.signal,
    },
    request.transport,
    request.context,
  );

  return sent;
}

function isRefusedForKey(result: ResponseResult): boolean {
  const isRefused =
    !result.isOk &&
    result.failure.kind === "http" &&
    KEY_REFUSED_STATUSES.has(result.failure.status);

  return isRefused;
}

function isBodyRefused(error: UpstreamError): boolean {
  const isRefused =
    error.failure.kind === "http" && BODY_REFUSED_STATUSES.has(error.failure.status);

  return isRefused;
}

function isCheckStopped(error: UpstreamError): boolean {
  const failureClass = classifyFailure(error.failure);
  const isStopped = error.failure.kind === "timeout" || failureClass === "cancelled";

  return isStopped;
}

// why: the provider checks the key only for a model it knows, so the model comes from its own list
function pickListedModel(provider: Provider, listedIds: ReadonlySet<string>): string {
  const configured = provider.models.find((id) => listedIds.has(id));
  const model = configured ?? [...listedIds][0] ?? provider.models[0] ?? "";

  return model;
}

export type { KeyProof, KeyProofRequest };
export { proveKeyBeyondList };
