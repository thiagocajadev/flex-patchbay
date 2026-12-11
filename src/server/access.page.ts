import { randomBytes } from "node:crypto";

// why: a restart hands the live sessions to the successor, so the page that asked for it stays signed in; codes never travel, being single use
type PageSessionRecord = { sessionId: string; createdAt: number; seenAt: number };

type PageAccess = {
  mintCode: () => string;
  redeemCode: (code: string) => string | undefined;
  admitSession: (sessionId: string | undefined) => boolean;
  listSessions: () => PageSessionRecord[];
  adoptSessions: (records: readonly PageSessionRecord[]) => void;
};

type PageAccessOptions = { now?: () => number };

type PageSession = { createdAt: number; seenAt: number };

const SECRET_BYTES = 32;
const SECRET_SHAPE = /^[A-Za-z0-9_-]{43}$/;
const CODE_LIFETIME_MS = 120_000;
const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const CODE_PARAMETER = "code";
// why: a page whose service worker is installed forwards its navigations with Sec-Fetch-Dest empty; only a browser navigation carries Sec-Fetch-Mode navigate
const NAVIGATION_DESTINATIONS: ReadonlySet<string> = new Set(["document", "empty"]);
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

  const listSessions = () => {
    dropEndedSessions(sessions, now());
    const records = [...sessions].map(([sessionId, session]) => ({ sessionId, ...session }));

    return records;
  };

  // why: an adopted session keeps its own creation time, so a restart never extends its absolute lifetime
  const adoptSessions = (records: readonly PageSessionRecord[]) => {
    const adoptable = records.filter(
      (record) => SECRET_SHAPE.test(record.sessionId) && isAdoptable(record, now()),
    );

    for (const { sessionId, createdAt, seenAt } of adoptable) {
      sessions.set(sessionId, { createdAt, seenAt });
    }
  };

  const pageAccess: PageAccess = {
    mintCode,
    redeemCode,
    admitSession,
    listSessions,
    adoptSessions,
  };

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

// why: a time ahead of this clock would make a session that never ends, so only past times that ended no limit are taken
function isAdoptable(record: PageSessionRecord, moment: number): boolean {
  const isPast = record.createdAt <= record.seenAt && record.seenAt <= moment;
  const isAdoptable = isPast && isSessionLive(record, moment);

  return isAdoptable;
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

// why: the CLI opens the page through an owner-only file:// redirect so the code stays off command lines, and a browser marks that navigation cross-site; only this shape (a top-level GET of a page with a code) may come from another site, and the page entry refuses it unless the code is valid
function isPageEntryNavigation(request: Request): boolean {
  const url = new URL(request.url);
  // why: Hono routes on the decoded path, so an encoded one (/%61pi/...) could pass as a page here and reach /api; page paths never need encoding
  const isPagePath =
    !url.pathname.includes("%") &&
    !url.pathname.startsWith("/api/") &&
    !url.pathname.startsWith("/v1/");
  const isEntry =
    request.method === "GET" &&
    isPagePath &&
    url.searchParams.has(CODE_PARAMETER) &&
    request.headers.get("sec-fetch-mode") === "navigate" &&
    NAVIGATION_DESTINATIONS.has(request.headers.get("sec-fetch-dest") ?? "");

  return isEntry;
}

// why: the code rides in the query, so the server redeems it before any script runs; the URL keeps a hash screen such as #/status after it
function composePageEntry(address: string, code: string): string {
  const entry = new URL(address);

  entry.searchParams.set(CODE_PARAMETER, code);
  const composed = entry.toString();

  return composed;
}

export type { PageAccess, PageSessionRecord };
export {
  CODE_LIFETIME_MS,
  CODE_PARAMETER,
  composePageCookieName,
  composePageEntry,
  createPageAccess,
  isPageEntryNavigation,
};
