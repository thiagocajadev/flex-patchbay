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
  | { kind: "patchbay"; facts: RunningFacts };

type ProbeOptions = {
  port: number;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

// why: longer than the 5 s cap on the npm and registry calls behind /api/server, so a slow first answer is not read as another program
const PROBE_TIMEOUT_MS = 8000;
const LOOPBACK_ADDRESS = "http://127.0.0.1";
const PAGE_TOKEN_HEADER = "x-flex-patchbay-token";
const NOTHING: PortAnswer = { kind: "nothing" };
const OTHER: PortAnswer = { kind: "other" };
const SILENT: PortAnswer = { kind: "silent" };
const TIMEOUT_ERROR = "TimeoutError";
const REFUSED_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "EADDRNOTAVAIL"]);
const SESSION_FALLBACKS: Readonly<Record<"refused" | "silent" | "unclear", PortAnswer>> = {
  refused: NOTHING,
  silent: SILENT,
  unclear: OTHER,
};

// why: a request from a CLI carries no Origin, so the guard serves /api/session to it as it does to the page; a 0.8.0 proxy answers the same two routes
async function probePort(options: ProbeOptions): Promise<PortAnswer> {
  const base = `${LOOPBACK_ADDRESS}:${options.port}`;
  const session = await askJson(`${base}/api/session`, {}, options);

  if (session.kind !== "answered") {
    const unanswered = SESSION_FALLBACKS[session.kind];

    return unanswered;
  }

  const token = readString(session.body, ["data", "token"]);

  if (token === undefined) {
    return OTHER;
  }

  const server = await askJson(`${base}/api/server`, { [PAGE_TOKEN_HEADER]: token }, options);

  if (server.kind === "silent") {
    return SILENT;
  }

  const facts = server.kind === "answered" ? readRunningFacts(server.body) : undefined;
  const answer: PortAnswer = facts === undefined ? OTHER : { kind: "patchbay", facts };

  return answer;
}

type JsonAnswer =
  | { kind: "answered"; body: unknown }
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
    const answer: JsonAnswer =
      response.ok && body !== undefined ? { kind: "answered", body } : { kind: "unclear" };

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
