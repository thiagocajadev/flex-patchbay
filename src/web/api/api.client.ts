import type { ApiProblem, ApiResult } from "./api.contract.ts";

type HttpMethod = "GET" | "PUT" | "POST" | "DELETE";

type ApiClient = <Value>(
  method: HttpMethod,
  path: string,
  body?: unknown,
) => Promise<ApiResult<Value>>;

type ApiCall = { method: HttpMethod; path: string; body: unknown; token: string };

const OFFLINE_STATUS = 0;
const UNAUTHORIZED_STATUS = 401;
const SESSION_PATH = "/api/session";
const TOKEN_HEADER = "x-flex-patchbay-token";

// why: the only module that calls fetch; services and screens see ApiResult, never a raw response
// why: every settings call carries the access token the server hands this same-origin page (Epic 6 SPEC)
function createApiClient(fetchApi: typeof fetch = globalThis.fetch.bind(globalThis)): ApiClient {
  let session: Promise<ApiResult<{ token: string }>> | undefined;
  // why: after a 401 only the first caller fetches a new session; the others reuse it instead of each fetching one
  const readToken = (staleSession: typeof session) => {
    if (session === undefined || session === staleSession) {
      session = callApi<{ token: string }>(fetchApi, {
        method: "GET",
        path: SESSION_PATH,
        body: undefined,
        token: "",
      });
    }

    return session;
  };
  const client: ApiClient = async <Value>(method: HttpMethod, path: string, body?: unknown) => {
    const first = await callWithSession<Value>({ method, path, body }, undefined);
    const isRefused = !first.result.isOk && first.result.problem.status === UNAUTHORIZED_STATUS;
    const retried = isRefused
      ? await callWithSession<Value>({ method, path, body }, first.usedSession)
      : first;

    return retried.result;
  };

  async function callWithSession<Value>(
    call: Omit<ApiCall, "token">,
    staleSession: typeof session,
  ): Promise<{ result: ApiResult<Value>; usedSession: typeof session }> {
    const usedSession = readToken(staleSession);
    const token = await usedSession;

    if (!token.isOk) {
      if (session === usedSession) {
        session = undefined;
      }

      return { result: token, usedSession };
    }

    const result = await callApi<Value>(fetchApi, { ...call, token: token.value.token });
    const answered = { result, usedSession };

    return answered;
  }

  return client;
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
  const { method, path, body, token } = call;
  const headers: Record<string, string> = token === "" ? {} : { [TOKEN_HEADER]: token };

  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }

  try {
    const response = await fetchApi(path, {
      method,
      headers,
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
export { createApiClient, OFFLINE_STATUS };
