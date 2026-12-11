import { createNonce, matchesIdentityProof } from "./access.proof.ts";
import { matchesToken } from "./access.token.ts";
import { readNumber, readPath, readString } from "./json.read.ts";

type RunningFacts = {
  version: string;
  address: string;
  pid?: number;
  mode?: string;
  startedAt?: string;
  autostart?: unknown;
};

type PortAnswer =
  | { kind: "nothing" }
  | { kind: "other" }
  | { kind: "silent" }
  | { kind: "foreign" }
  | { kind: "patchbay"; facts: RunningFacts };

type ProbeOptions = {
  port: number;
  token: string | undefined;
  fetch?: typeof fetch;
  timeoutMs?: number;
  nonce?: string;
};

type TrustResult = { kind: "trusted"; token: string } | { kind: "refused"; answer: PortAnswer };

// why: longer than the 5 s cap on the npm and registry calls behind /api/server, so a slow first answer is not read as another program
const PROBE_TIMEOUT_MS = 8000;
const LOOPBACK_ADDRESS = "http://127.0.0.1";
const PAGE_TOKEN_HEADER = "x-flex-patchbay-token";
const NOTHING: PortAnswer = { kind: "nothing" };
const OTHER: PortAnswer = { kind: "other" };
const SILENT: PortAnswer = { kind: "silent" };
const FOREIGN: PortAnswer = { kind: "foreign" };
const STATUS_UNAUTHORIZED = 401;
const UNAUTHORIZED_CODE = "UNAUTHORIZED";
const TIMEOUT_ERROR = "TimeoutError";
const REFUSED_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "EADDRNOTAVAIL"]);
const UNANSWERED: Readonly<Record<"refused" | "silent" | "unclear", PortAnswer>> = {
  refused: NOTHING,
  silent: SILENT,
  unclear: OTHER,
};

// why: the token comes from this user's vault and goes only to a proxy that first proved it holds the same one, so a program another user started on the port never receives it (fix review B1)
async function probePort(options: ProbeOptions): Promise<PortAnswer> {
  const base = `${LOOPBACK_ADDRESS}:${options.port}`;
  const trust = await establishTrust(base, options);

  if (trust.kind === "refused") {
    return trust.answer;
  }

  const server = await askJson(`${base}/api/server`, { [PAGE_TOKEN_HEADER]: trust.token }, options);

  if (server.kind === "silent") {
    return SILENT;
  }

  const facts = server.kind === "answered" ? readRunningFacts(server.body) : undefined;
  const answer: PortAnswer = facts === undefined ? OTHER : { kind: "patchbay", facts };

  return answer;
}

async function establishTrust(base: string, options: ProbeOptions): Promise<TrustResult> {
  const nonce = options.nonce ?? createNonce();
  const identity = await askJson(`${base}/api/identity?nonce=${nonce}`, {}, options);

  if (identity.kind !== "answered") {
    const unanswered: TrustResult = { kind: "refused", answer: UNANSWERED[identity.kind] };

    return unanswered;
  }

  if (identity.status === STATUS_UNAUTHORIZED) {
    const legacy = await trustLegacyProxy(identity.body, base, options);

    return legacy;
  }

  const proof = readString(identity.body, ["data", "proof"]);
  const isProven =
    proof !== undefined &&
    options.token !== undefined &&
    matchesIdentityProof(proof, { token: options.token, port: String(options.port), nonce });
  const trust: TrustResult =
    isProven && options.token !== undefined
      ? { kind: "trusted", token: options.token }
      : { kind: "refused", answer: proof === undefined ? OTHER : FOREIGN };

  return trust;
}

// why: a proxy before 0.17.0 has no identity route and still hands out its token, so the CLI reads that token and compares it with its own instead of sending its own; a version restart keeps working
async function trustLegacyProxy(
  refusal: unknown,
  base: string,
  options: ProbeOptions,
): Promise<TrustResult> {
  if (readString(refusal, ["error", "code"]) !== UNAUTHORIZED_CODE) {
    const other: TrustResult = { kind: "refused", answer: OTHER };

    return other;
  }

  const session = await askJson(`${base}/api/session`, {}, options);

  if (session.kind !== "answered") {
    const unanswered: TrustResult = { kind: "refused", answer: UNANSWERED[session.kind] };

    return unanswered;
  }

  const handed = readString(session.body, ["data", "token"]);
  const isOwn = options.token !== undefined && matchesToken(handed, options.token);
  const trust: TrustResult =
    isOwn && options.token !== undefined
      ? { kind: "trusted", token: options.token }
      : { kind: "refused", answer: FOREIGN };

  return trust;
}

type JsonAnswer =
  | { kind: "answered"; status: number; body: unknown }
  | { kind: "refused" }
  | { kind: "silent" }
  | { kind: "unclear" };

async function askJson(
  address: string,
  headers: Record<string, string>,
  options: ProbeOptions,
): Promise<JsonAnswer> {
  const send = options.fetch ?? fetch;

  try {
    const response = await send(address, {
      headers,
      signal: AbortSignal.timeout(options.timeoutMs ?? PROBE_TIMEOUT_MS),
    });
    const body: unknown = await response.json().catch(() => undefined);
    const isUsable = response.ok || response.status === STATUS_UNAUTHORIZED;
    const answer: JsonAnswer =
      isUsable && body !== undefined
        ? { kind: "answered", status: response.status, body }
        : { kind: "unclear" };

    return answer;
  } catch (error) {
    const failed: JsonAnswer = isRefused(error)
      ? { kind: "refused" }
      : readString(error, ["name"]) === TIMEOUT_ERROR
        ? { kind: "silent" }
        : { kind: "unclear" };

    return failed;
  }
}

function isRefused(error: unknown): boolean {
  const code = readString(error, ["cause", "code"]) ?? readString(error, ["code"]);
  const wasRefused = code !== undefined && REFUSED_CODES.has(code);

  return wasRefused;
}

function readRunningFacts(body: unknown): RunningFacts | undefined {
  const version = readString(body, ["data", "version"]);
  const address = readString(body, ["data", "address"]);

  if (version === undefined || address === undefined) {
    return undefined;
  }

  const facts: RunningFacts = {
    version,
    address,
    pid: readNumber(body, ["data", "pid"]),
    mode: readString(body, ["data", "mode"]),
    startedAt: readString(body, ["data", "startedAt"]),
    autostart: readPath(body, ["data", "autostart"]),
  };

  return facts;
}

export type { PortAnswer, RunningFacts };
export { probePort };
