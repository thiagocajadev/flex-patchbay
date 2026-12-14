import { PAGE_TOKEN_HEADER } from "./access.guard.ts";
import { readPath, readString } from "./json.read.ts";

type UpdateRequestAnswer =
  | { kind: "accepted"; version: string; provenance?: string }
  | { kind: "refused"; status: number; title: string; detail: string; reason?: string }
  | { kind: "unreachable"; reason: string };

type UpdateClientDependencies = {
  readToken: () => Promise<string | undefined>;
  fetch?: typeof fetch;
};

const STATUS_ACCEPTED = 202;
// why: the proxy asks the registry before it answers, and npm view may take up to 30 s on a cold cache
const UPDATE_REQUEST_TIMEOUT_MS = 45_000;

// why: the CLI is a separate process, so it asks the running proxy with the token from this user's vault, as the page code exchange does
async function askProxyToUpdate(
  address: string,
  dependencies: UpdateClientDependencies,
): Promise<UpdateRequestAnswer> {
  const token = await dependencies.readToken();

  if (token === undefined) {
    const locked: UpdateRequestAnswer = {
      kind: "unreachable",
      reason: "the access token could not be read from this user's vault",
    };

    return locked;
  }

  try {
    const response = await (dependencies.fetch ?? fetch)(`${new URL(address).origin}/api/update`, {
      method: "POST",
      headers: { [PAGE_TOKEN_HEADER]: token },
      signal: AbortSignal.timeout(UPDATE_REQUEST_TIMEOUT_MS),
    });
    const body: unknown = await response.json().catch(() => undefined);
    const answer = readUpdateAnswer(response.status, body);

    return answer;
  } catch (error) {
    const unreachable: UpdateRequestAnswer = { kind: "unreachable", reason: String(error) };

    return unreachable;
  }
}

function readUpdateAnswer(status: number, body: unknown): UpdateRequestAnswer {
  const version = readString(body, ["data", "version"]);

  if (status === STATUS_ACCEPTED && version !== undefined) {
    const provenance = readString(body, ["data", "provenance"]);
    const accepted: UpdateRequestAnswer = {
      kind: "accepted",
      version,
      ...(provenance === undefined ? {} : { provenance }),
    };

    return accepted;
  }

  const reason = readString(readPath(body, ["error", "errors", 0]), ["reason"]);
  const refused: UpdateRequestAnswer = {
    kind: "refused",
    status,
    title: readString(body, ["error", "title"]) ?? `the proxy answered ${status}`,
    detail: readString(body, ["error", "detail"]) ?? "",
    ...(reason === undefined ? {} : { reason }),
  };

  return refused;
}

export type { UpdateRequestAnswer };
export { askProxyToUpdate };
