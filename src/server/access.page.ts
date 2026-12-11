import { randomBytes } from "node:crypto";

type PageAccess = {
  mintCode: () => string;
  redeemCode: (code: string) => string | undefined;
  admitSession: (sessionId: string | undefined) => boolean;
};

type PageAccessOptions = { now?: () => number };

type PageSession = { createdAt: number; seenAt: number };

const SECRET_BYTES = 32;
const CODE_LIFETIME_MS = 120_000;
const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const CODE_PARAMETER = "code";
const COOKIE_PREFIX = "flex-patchbay-";

// why: the page proves it was opened by this user's CLI or tray, which alone can mint a code; codes and sessions live in this process only, so a restart ends them (fix SPEC Q2)
function createPageAccess(options: PageAccessOptions = {}): PageAccess {
  const now = options.now ?? Date.now;
  const codes = new Map<string, number>();
  const sessions = new Map<string, PageSession>();

  const mintCode = () => {
    dropExpiredCodes(codes, now());
    dropEndedSessions(sessions, now());
    const code = createSecret();

    codes.set(code, now() + CODE_LIFETIME_MS);

    return code;
  };

  const redeemCode = (code: string) => {
    const expiresAt = codes.get(code);

    codes.delete(code);

    if (expiresAt === undefined || expiresAt <= now()) {
      return undefined;
    }

    const sessionId = createSecret();

    sessions.set(sessionId, { createdAt: now(), seenAt: now() });

    return sessionId;
  };

  const admitSession = (sessionId: string | undefined) => {
    const session = sessionId === undefined ? undefined : sessions.get(sessionId);

    if (sessionId === undefined || session === undefined) {
      return false;
    }

    const isLive = isSessionLive(session, now());

    if (!isLive) {
      sessions.delete(sessionId);
      return false;
    }

    session.seenAt = now();

    return true;
  };

  const pageAccess: PageAccess = { mintCode, redeemCode, admitSession };

  return pageAccess;
}

function dropExpiredCodes(codes: Map<string, number>, moment: number): void {
  for (const [code, expiresAt] of codes) {
    if (expiresAt <= moment) {
      codes.delete(code);
    }
  }
}

// why: a session whose cookie never comes back would otherwise stay in memory until the proxy stops
function dropEndedSessions(sessions: Map<string, PageSession>, moment: number): void {
  for (const [sessionId, session] of sessions) {
    if (!isSessionLive(session, moment)) {
      sessions.delete(sessionId);
    }
  }
}

function createSecret(): string {
  const secret = randomBytes(SECRET_BYTES).toString("base64url");

  return secret;
}

// why: a session ends after a long idle spell and after an absolute limit, so a cookie left in a browser does not stay a credential forever (security.md, Authentication Strength)
function isSessionLive(session: PageSession, moment: number): boolean {
  const isIdleTooLong = moment - session.seenAt > SESSION_IDLE_MS;
  const isTooOld = moment - session.createdAt > SESSION_LIFETIME_MS;
  const isLive = !isIdleTooLong && !isTooOld;

  return isLive;
}

// why: a browser sends a 127.0.0.1 cookie to every port, so the name carries the port and a proxy on 4199 never overwrites the session of the one on 4180
function composePageCookieName(address: string): string {
  const name = `${COOKIE_PREFIX}${new URL(address).port}`;

  return name;
}

// why: the code rides in the query, so the server redeems it before any script runs; the URL keeps a hash screen such as #/status after it
function composePageEntry(address: string, code: string): string {
  const entry = new URL(address);

  entry.searchParams.set(CODE_PARAMETER, code);
  const composed = entry.toString();

  return composed;
}

export type { PageAccess };
export {
  CODE_LIFETIME_MS,
  CODE_PARAMETER,
  composePageCookieName,
  composePageEntry,
  createPageAccess,
};
