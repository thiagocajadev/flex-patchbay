import type { UpstreamFailure } from "./fallback.policy.ts";
import { parseJson, readPath } from "./json.read.ts";
import { redactSecrets } from "./secret.redact.ts";
import type { UpstreamError } from "./upstream.contract.ts";

type FailureContext = { providerLabel: string; secrets: readonly string[] };

type ErrorSummary = { message: string; code?: string };

type StatusRemap = (status: number, summary: ErrorSummary) => number | undefined;

const MAX_DETAIL_LENGTH = 500;
const ABORT_ERROR = "AbortError";
const TIMEOUT_ERROR = "TimeoutError";
const RETRY_AFTER_HEADER = "retry-after";

const STATUS_OK = 200;
const STATUS_BAD_REQUEST = 400;
const STATUS_UNAUTHORIZED = 401;
const STATUS_NOT_FOUND = 404;
const STATUS_TOO_MANY_REQUESTS = 429;
const STATUS_UNAVAILABLE = 503;
const GEMINI_INVALID_KEY = /valid API key/i;
const GROQ_FLEX_CAPACITY = 498;
const CLOUDFLARE_MODEL_UNAVAILABLE_CODES: ReadonlySet<string> = new Set(["5007", "5028", "5035"]);

// why: providers report a rejected key or a missing model under a generic status (docs/wire-contracts.md)
const STATUS_REMAPS: readonly StatusRemap[] = [
  (status, summary) =>
    status === STATUS_BAD_REQUEST && GEMINI_INVALID_KEY.test(summary.message)
      ? STATUS_UNAUTHORIZED
      : undefined,
  (status) => (status === GROQ_FLEX_CAPACITY ? STATUS_TOO_MANY_REQUESTS : undefined),
  (_status, summary) =>
    CLOUDFLARE_MODEL_UNAVAILABLE_CODES.has(summary.code ?? "") ? STATUS_NOT_FOUND : undefined,
  (status) => (status > STATUS_OK && status < 300 ? STATUS_UNAVAILABLE : undefined),
];

function failureFromTransport(
  error: unknown,
  signal: AbortSignal,
  context: FailureContext,
): UpstreamError {
  const errorName = error instanceof Error ? error.name : "";
  const isTimeout = errorName === TIMEOUT_ERROR || signal.reason?.name === TIMEOUT_ERROR;

  if (isTimeout) {
    const timedOut = describeFailure({ kind: "timeout" }, "the request timed out", context);

    return timedOut;
  }

  if (signal.aborted || errorName === ABORT_ERROR) {
    const cancelled = describeFailure({ kind: "cancelled" }, "the request was cancelled", context);

    return cancelled;
  }

  const code = readCauseCode(error);
  const failure: UpstreamFailure =
    code === undefined ? { kind: "network" } : { kind: "network", code };
  const reason = error instanceof Error ? error.message : String(error);
  const network = describeFailure(failure, `the connection failed: ${reason}`, context);

  return network;
}

function readCauseCode(error: unknown): string | undefined {
  const cause = error instanceof Error ? error.cause : undefined;
  const code =
    typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string"
      ? cause.code
      : undefined;

  return code;
}

async function failureFromResponse(
  response: Response,
  context: FailureContext,
): Promise<UpstreamError> {
  const bodyText = await response.text().catch(() => "");
  const summary = summarizeErrorBody(bodyText);
  const status = remapStatus(response.status, summary);
  const retryAfter = response.headers.get(RETRY_AFTER_HEADER) ?? undefined;
  const failure: UpstreamFailure =
    retryAfter === undefined ? { kind: "http", status } : { kind: "http", status, retryAfter };
  const described = describeFailure(
    failure,
    `HTTP ${response.status}: ${summary.message}`,
    context,
  );

  return described;
}

function failureFromStreamError(
  status: number,
  summary: ErrorSummary,
  context: FailureContext,
): UpstreamError {
  const failure: UpstreamFailure = { kind: "http", status: remapStatus(status, summary) };
  const described = describeFailure(
    failure,
    `error inside the stream: ${summary.message}`,
    context,
  );

  return described;
}

function failureFromBrokenStream(
  code: string,
  reason: string,
  context: FailureContext,
): UpstreamError {
  const described = describeFailure({ kind: "network", code }, reason, context);

  return described;
}

function summarizeErrorBody(bodyText: string): ErrorSummary {
  const parsed = parseJson(bodyText);
  const candidates = [
    readPath(parsed, ["error"]),
    readPath(parsed, [0, "error"]),
    readPath(parsed, ["errors", 0]),
    parsed,
  ];

  for (const candidate of candidates) {
    const summary = summarizeErrorObject(candidate);

    if (summary !== undefined) {
      return summary;
    }
  }

  const fallback: ErrorSummary = { message: bodyText.trim() === "" ? "no error body" : bodyText };

  return fallback;
}

function summarizeErrorObject(candidate: unknown): ErrorSummary | undefined {
  if (typeof candidate === "string" && candidate !== "") {
    const plain: ErrorSummary = { message: candidate };

    return plain;
  }

  const message = readPath(candidate, ["message"]) ?? readPath(candidate, ["detail"]);

  if (typeof message !== "string") {
    return undefined;
  }

  const code = [
    readPath(candidate, ["status"]),
    readPath(candidate, ["code"]),
    readPath(candidate, ["type"]),
  ].find((value) => (typeof value === "string" && value !== "") || typeof value === "number");
  const summary: ErrorSummary = code === undefined ? { message } : { message, code: String(code) };

  return summary;
}

function remapStatus(status: number, summary: ErrorSummary): number {
  const remapped = STATUS_REMAPS.map((remap) => remap(status, summary)).find(
    (candidate) => candidate !== undefined,
  );
  const finalStatus = remapped ?? status;

  return finalStatus;
}

function describeFailure(
  failure: UpstreamFailure,
  reason: string,
  context: FailureContext,
): UpstreamError {
  const fullDetail = redactSecrets(`${context.providerLabel}: ${reason}`, context.secrets);
  const detail =
    fullDetail.length > MAX_DETAIL_LENGTH
      ? `${fullDetail.slice(0, MAX_DETAIL_LENGTH)}…`
      : fullDetail;
  const described: UpstreamError = { failure, detail };

  return described;
}

export type { ErrorSummary, FailureContext };
export {
  failureFromBrokenStream,
  failureFromResponse,
  failureFromStreamError,
  failureFromTransport,
  summarizeErrorBody,
};
