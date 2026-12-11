import type { ApiProblem, ApiResult } from "./api.contract.ts";

type HttpMethod = "GET" | "PUT" | "POST" | "DELETE";

type ApiClient = <Value>(
  method: HttpMethod,
  path: string,
  body?: unknown,
) => Promise<ApiResult<Value>>;

type ApiCall = { method: HttpMethod; path: string; body: unknown };

type LockoutListener = () => void;

const OFFLINE_STATUS = 0;
const UNAUTHORIZED_STATUS = 401;
const lockoutListeners = new Set<LockoutListener>();

// why: the only module that calls fetch; services and screens see ApiResult, never a raw response
// why: the page proves itself with the HttpOnly cookie it got from a one-time code, which a same-origin fetch sends, so no script on the page holds a credential (fix SPEC)
function createApiClient(fetchApi: typeof fetch = globalThis.fetch.bind(globalThis)): ApiClient {
  const client: ApiClient = async <Value>(method: HttpMethod, path: string, body?: unknown) => {
    const result = await callApi<Value>(fetchApi, { method, path, body });

    if (!result.isOk && result.problem.status === UNAUTHORIZED_STATUS) {
      announceLockout();
    }

    return result;
  };

  return client;
}

// why: a session can end while a screen is open (a restart, 12 idle hours), and every screen then shows how to get in, not its own error
function watchLockout(listener: LockoutListener): () => void {
  lockoutListeners.add(listener);
  const unwatch = () => {
    lockoutListeners.delete(listener);
  };

  return unwatch;
}

function announceLockout(): void {
  for (const listener of lockoutListeners) {
    listener();
  }
}

async function callApi<Value>(fetchApi: typeof fetch, call: ApiCall): Promise<ApiResult<Value>> {
  const response = await sendRequest(fetchApi, call);

  if (response === undefined) {
    return offline<Value>();
  }

  const result = await readEnvelope<Value>(response);

  return result;
}

async function sendRequest(fetchApi: typeof fetch, call: ApiCall): Promise<Response | undefined> {
  const { method, path, body } = call;
  const headers: Record<string, string> = {};

  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }

  try {
    const response = await fetchApi(path, {
      method,
      headers,
      credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    return response;
  } catch {
    return undefined;
  }
}

async function readEnvelope<Value>(response: Response): Promise<ApiResult<Value>> {
  const envelope: unknown = await response.json().catch(() => undefined);

  if (isSuccess<Value>(envelope) && response.ok) {
    const success: ApiResult<Value> = { isOk: true, value: envelope.data };

    return success;
  }

  const problem: ApiProblem = isFailure(envelope)
    ? envelope.error
    : { status: response.status, title: response.statusText, detail: `HTTP ${response.status}` };
  const failed: ApiResult<Value> = { isOk: false, problem };

  return failed;
}

function isSuccess<Value>(envelope: unknown): envelope is { ok: true; data: Value } {
  const isOk =
    typeof envelope === "object" && envelope !== null && (envelope as { ok?: unknown }).ok === true;

  return isOk;
}

function isFailure(envelope: unknown): envelope is { ok: false; error: ApiProblem } {
  const error = (envelope as { error?: { detail?: unknown } } | undefined)?.error;
  const isProblem =
    (envelope as { ok?: unknown } | undefined)?.ok === false && typeof error?.detail === "string";

  return isProblem;
}

function offline<Value>(): ApiResult<Value> {
  const failed: ApiResult<Value> = {
    isOk: false,
    problem: { status: OFFLINE_STATUS, title: "offline", detail: "the server did not answer" },
  };

  return failed;
}

export type { ApiClient, HttpMethod };
export { createApiClient, OFFLINE_STATUS, UNAUTHORIZED_STATUS, watchLockout };
