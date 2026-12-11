import { composePageEntry } from "./access.page.ts";
import { readString } from "./json.read.ts";

type PageEntryDependencies = {
  readToken: () => Promise<string | undefined>;
  fetch?: typeof fetch;
  pause?: (milliseconds: number) => Promise<void>;
};

const PAGE_TOKEN_HEADER = "x-flex-patchbay-token";
const REQUEST_TIMEOUT_MS = 5000;
const TOKEN_WAIT_MS = 3000;
const TOKEN_POLL_MS = 100;

const pauseFor = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

// why: the CLI is a separate process, so it trades the token from this user's vault for a one-time code the running proxy minted; undefined means the page opens without one
async function requestPageEntry(
  address: string,
  dependencies: PageEntryDependencies,
): Promise<string | undefined> {
  const token = await waitForToken(dependencies);

  if (token === undefined) {
    return undefined;
  }

  const code = await requestPageCode(new URL(address).origin, token, dependencies);
  const entry = code === undefined ? undefined : composePageEntry(address, code);

  return entry;
}

// why: a service started a moment ago writes its token just after it says ready, so the CLI waits for it briefly instead of opening a page that cannot get in
async function waitForToken(dependencies: PageEntryDependencies): Promise<string | undefined> {
  const pause = dependencies.pause ?? pauseFor;

  for (let waited = 0; waited < TOKEN_WAIT_MS; waited += TOKEN_POLL_MS) {
    const token = await dependencies.readToken();

    if (token !== undefined) {
      return token;
    }

    await pause(TOKEN_POLL_MS);
  }

  return undefined;
}

async function requestPageCode(
  origin: string,
  token: string,
  dependencies: PageEntryDependencies,
): Promise<string | undefined> {
  const send = dependencies.fetch ?? fetch;

  try {
    const response = await send(`${origin}/api/page-codes`, {
      method: "POST",
      headers: { [PAGE_TOKEN_HEADER]: token },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body: unknown = await response.json().catch(() => undefined);
    const code = response.ok ? readString(body, ["data", "code"]) : undefined;

    return code;
  } catch {
    return undefined;
  }
}

export { requestPageEntry };
