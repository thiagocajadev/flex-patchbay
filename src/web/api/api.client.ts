import type { ApiProblem, ApiResult } from "./api.contract.ts";

type HttpMethod = "GET" | "PUT" | "POST" | "DELETE";

type ApiClient = <Value>(
  method: HttpMethod,
  path: string,
  body?: unknown,
) => Promise<ApiResult<Value>>;

const OFFLINE_STATUS = 0;

// why: the only module that calls fetch; services and screens see ApiResult, never a raw response
function createApiClient(fetchApi: typeof fetch = globalThis.fetch.bind(globalThis)): ApiClient {
  const client: ApiClient = async <Value>(method: HttpMethod, path: string, body?: unknown) => {
    const response = await sendRequest(fetchApi, method, path, body);

    if (response === undefined) {
      return offline<Value>();
    }

    const result = await readEnvelope<Value>(response);

    return result;
  };

  return client;
}

async function sendRequest(
  fetchApi: typeof fetch,
  method: HttpMethod,
  path: string,
  body: unknown,
): Promise<Response | undefined> {
  try {
    const response = await fetchApi(path, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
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
