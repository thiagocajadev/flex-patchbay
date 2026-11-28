import type { AccountQuota, UpstreamFailure } from "./fallback.policy.ts";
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
const REMAINING_HEADER = "x-ratelimit-remaining";
const RESET_HEADER = "x-ratelimit-reset";
const STATUS_TOO_MANY = 429;
// why: other providers word a per-model daily limit the same way ("per day per model"), so only OpenRouter's account-wide wording rests the provider without headers (review 2026-11-27)
const DAILY_QUOTA_MESSAGE = /free-models-per-day/i;
// why: OpenRouter sends X-RateLimit-Reset in epoch milliseconds; a smaller number is a duration or seconds of another provider, read by Retry-After instead
const EARLIEST_EPOCH_MS = 1_000_000_000_000;

const STATUS_OK = 200;
const STATUS_BAD_REQUEST = 400;
const STATUS_UNAUTHORIZED = 401;
const STATUS_PAYMENT_REQUIRED = 402;
const STATUS_NOT_FOUND = 404;
const STATUS_SERVER_ERROR = 500;
const STATUS_UNAVAILABLE = 503;
const GEMINI_INVALID_KEY = /valid API key/i;
// why: OpenAI says it under a 429 and Anthropic under a 400 (Status, 2026-11-28); "exceeded your current quota" stays out because Gemini words an ordinary rate limit that way
const OUT_OF_CREDIT_MESSAGE = /no credits remaining|credit balance is too low/i;
const OUT_OF_CREDIT_CODE = "insufficient_quota";
const CLOUDFLARE_MODEL_UNAVAILABLE_CODES: ReadonlySet<string> = new Set(["5007", "5028", "5035"]);

// why: providers report a rejected key or a missing model under a generic status (docs/wire-contracts.md)
const STATUS_REMAPS: readonly StatusRemap[] = [
  (status, summary) =>
    status === STATUS_BAD_REQUEST && GEMINI_INVALID_KEY.test(summary.message)
      ? STATUS_UNAUTHORIZED
      : undefined,
  (_status, summary) =>
    CLOUDFLARE_MODEL_UNAVAILABLE_CODES.has(summary.code ?? "") ? STATUS_NOT_FOUND : undefined,
  (status, summary) =>
    status >= STATUS_BAD_REQUEST &&
    status < STATUS_SERVER_ERROR &&
    (summary.code === OUT_OF_CREDIT_CODE || OUT_OF_CREDIT_MESSAGE.test(summary.message))
      ? STATUS_PAYMENT_REQUIRED
      : undefined,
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
  const quota = readAccountQuota(status, response.headers, summary);
  const failure: UpstreamFailure = {
    kind: "http",
    status,
    ...(retryAfter === undefined ? {} : { retryAfter }),
    ...(quota === undefined ? {} : { quota }),
  };
  const described = describeFailure(
    failure,
    `HTTP ${response.status}: ${summary.message}`,
    context,
  );

  return described;
}

function readAccountQuota(
  status: number,
  headers: Headers,
  summary: ErrorSummary,
): AccountQuota | undefined {
  if (status !== STATUS_TOO_MANY) {
    return undefined;
  }

  const reset = Number(headers.get(RESET_HEADER) ?? Number.NaN);
  const resetsAt = Number.isFinite(reset) && reset >= EARLIEST_EPOCH_MS ? reset : undefined;
  const isExhausted = headers.get(REMAINING_HEADER)?.trim() === "0" && resetsAt !== undefined;
  const isDaily = DAILY_QUOTA_MESSAGE.test(summary.message);

  if (!isExhausted && !isDaily) {
    return undefined;
  }

  const quota: AccountQuota = resetsAt === undefined ? { isDaily } : { isDaily, resetsAt };

  return quota;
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
