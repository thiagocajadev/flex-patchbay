import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { composePageCookieName, isPageEntryNavigation, type PageAccess } from "./access.page.ts";
import { matchesToken, type TokenReader } from "./access.token.ts";
import { type ApiProblem, composeFailure } from "./api.envelope.ts";
import { composeProblemResponse, type ProxyProblem } from "./proxy.errors.ts";

type AccessRefusal = { method: string; path: string; status: number; reason: string };

type AccessPlace = {
  address: string;
  readToken: TokenReader;
  pageAccess: PageAccess;
  onTokenRefused?: (refusal: AccessRefusal) => void;
};

type OfferedCredentials = { request: Request; path: string; pageSessionId: string | undefined };

type AccessDecision =
  | { isAllowed: true }
  | { isAllowed: false; status: number; reason: string; isTokenProblem: boolean };

const PAGE_TOKEN_HEADER = "x-flex-patchbay-token";
const ALLOWED: AccessDecision = { isAllowed: true };
// why: it answers only a proof bound to the caller's nonce, so the CLI can tell its own proxy before it sends the token (access.api.ts)
const OPEN_API_PATHS: ReadonlySet<string> = new Set(["/api/identity"]);
const STATUS_UNAUTHORIZED = 401;
const STATUS_FORBIDDEN = 403;
const STATUS_UNAVAILABLE = 503;
const BEARER_PREFIX = /^Bearer\s+/i;
// why: a browser marks requests from another site; harness CLIs send no Sec-Fetch-Site at all
const ALLOWED_FETCH_SITES = new Set(["same-origin", "none"]);
const CROSS_SITE_REASON = "requests from another site are refused";
const PROXY_CODES: ReadonlyMap<number, ProxyProblem["code"]> = new Map([
  [STATUS_UNAUTHORIZED, "UNAUTHORIZED"],
  [STATUS_FORBIDDEN, "FORBIDDEN"],
]);
const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

// why: any web page can send a simple POST to 127.0.0.1, so every request proves it comes from this machine's harnesses or this page (Epic 6 SPEC)
function createAccessGuard(place: AccessPlace): MiddlewareHandler {
  const port = new URL(place.address).port;
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  const allowedOrigins = new Set([...allowedHosts].map((host) => `http://${host}`));
  const cookieName = composePageCookieName(place.address);

  const guard: MiddlewareHandler = async (context, next) => {
    const request = context.req.raw;
    const path = context.req.path;
    const placement = checkPlacement(request, allowedHosts, allowedOrigins);
    const offered: OfferedCredentials = {
      request,
      path,
      pageSessionId: getCookie(context, cookieName),
    };
    const decision = placement.isAllowed ? await checkCredentials(offered, place) : placement;

    if (!decision.isAllowed) {
      // why: only a missing or wrong token is reported; a 403 comes from a browser page, and any page could fill the Status list with them (fix SPEC Q2)
      if (decision.isTokenProblem) {
        place.onTokenRefused?.({
          method: request.method,
          path,
          status: decision.status,
          reason: decision.reason,
        });
      }

      const refused = refuseRequest(path, decision);

      applySecurityHeaders(refused.headers);

      return refused;
    }

    await next();
    applySecurityHeaders(context.res.headers);
  };

  return guard;
}

// why: a Host other than loopback is DNS rebinding, and a foreign Origin or Sec-Fetch-Site is another page
function checkPlacement(
  request: Request,
  allowedHosts: ReadonlySet<string>,
  allowedOrigins: ReadonlySet<string>,
): AccessDecision {
  const host = new URL(request.url).host;
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  const refusal = !allowedHosts.has(host)
    ? `the Host "${host}" is not this proxy's loopback address`
    : origin !== null && !allowedOrigins.has(origin)
      ? `requests from the page "${origin}" are refused`
      : fetchSite !== null && !ALLOWED_FETCH_SITES.has(fetchSite) && !isPageEntryNavigation(request)
        ? CROSS_SITE_REASON
        : undefined;
  const decision: AccessDecision =
    refusal === undefined
      ? ALLOWED
      : { isAllowed: false, status: STATUS_FORBIDDEN, reason: refusal, isTokenProblem: false };

  return decision;
}

// why: /api/session is not open any more, since a CLI or another user's process sends no Origin and the placement checks let it through; only the identity proof is (fix SPEC)
async function checkCredentials(
  offered: OfferedCredentials,
  place: AccessPlace,
): Promise<AccessDecision> {
  const { request, path } = offered;
  const isApi = path.startsWith("/api/");
  const needsCredential = path.startsWith("/v1/") || (isApi && !OPEN_API_PATHS.has(path));

  if (!needsCredential) {
    return ALLOWED;
  }

  if (isApi && place.pageAccess.admitSession(offered.pageSessionId)) {
    return ALLOWED;
  }

  const token = await place.readToken();

  if (!token.isOk) {
    const unavailable: AccessDecision = {
      isAllowed: false,
      status: STATUS_UNAVAILABLE,
      reason: `the access token cannot be read: ${token.error.reason}. Fix: ${token.error.fix}`,
      isTokenProblem: false,
    };

    return unavailable;
  }

  const offeredToken = isApi
    ? (request.headers.get(PAGE_TOKEN_HEADER) ?? undefined)
    : readHarnessToken(request.headers);
  const decision: AccessDecision = matchesToken(offeredToken, token.value)
    ? ALLOWED
    : {
        isAllowed: false,
        status: STATUS_UNAUTHORIZED,
        reason: "the access token is missing or wrong",
        isTokenProblem: true,
      };

  return decision;
}

// why: Claude Code, Codex and Hermes send the token as a bearer; Anthropic SDK clients may send x-api-key
function readHarnessToken(headers: Headers): string | undefined {
  const authorization = headers.get("authorization");
  const bearer =
    authorization !== null && BEARER_PREFIX.test(authorization)
      ? authorization.replace(BEARER_PREFIX, "").trim()
      : "";
  const offered = bearer !== "" ? bearer : (headers.get("x-api-key") ?? undefined);

  return offered;
}

function refuseRequest(
  path: string,
  decision: Extract<AccessDecision, { isAllowed: false }>,
): Response {
  const fix = !decision.isTokenProblem
    ? "open the settings page at the address flex-patchbay printed"
    : path.startsWith("/api/")
      ? 'open the settings page with "flex-patchbay", or Open settings in its tray icon'
      : "connect the harness again from the settings page, or copy the token from its Harnesses screen";
  const message = `${decision.reason}. Fix: ${fix}`;

  if (path.startsWith("/v1/")) {
    const protocol = path.startsWith("/v1/messages") ? "anthropic-messages" : "openai-chat";
    const problem: ProxyProblem = {
      status: decision.status,
      code: PROXY_CODES.get(decision.status) ?? "UNAVAILABLE",
      message,
      isFixedBySettings: decision.status === STATUS_UNAVAILABLE,
    };
    const proxyRefusal = composeProblemResponse(protocol, problem);

    return proxyRefusal;
  }

  if (path.startsWith("/api/")) {
    const problem: ApiProblem = {
      status: decision.status,
      code:
        decision.status === STATUS_FORBIDDEN
          ? "FORBIDDEN"
          : decision.status === STATUS_UNAUTHORIZED
            ? "UNAUTHORIZED"
            : "UNAVAILABLE",
      title: "The request was refused",
      detail: message,
    };
    const apiRefusal = composeFailure("access.check", path, problem);

    return apiRefusal;
  }

  const pageRefusal = new Response(message, {
    status: decision.status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

  return pageRefusal;
}

// why: the page entry refuses a cross-site entry whose code is not valid with the same answer the guard gives any other cross-site request
function refuseCrossSitePage(path: string): Response {
  const refused = refuseRequest(path, {
    isAllowed: false,
    status: STATUS_FORBIDDEN,
    reason: CROSS_SITE_REASON,
    isTokenProblem: false,
  });

  return refused;
}

function applySecurityHeaders(headers: Headers): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value);
  }
}

export type { AccessRefusal };
export { ALLOWED_FETCH_SITES, createAccessGuard, PAGE_TOKEN_HEADER, refuseCrossSitePage };
