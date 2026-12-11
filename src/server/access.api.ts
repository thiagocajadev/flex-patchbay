import { type Context, Hono, type MiddlewareHandler } from "hono";
import { setCookie } from "hono/cookie";
import { ALLOWED_FETCH_SITES, refuseCrossSitePage } from "./access.guard.ts";
import {
  CODE_LIFETIME_MS,
  CODE_PARAMETER,
  composePageCookieName,
  type PageAccess,
} from "./access.page.ts";
import { composeIdentityProof, isNonce } from "./access.proof.ts";
import type { TokenReader } from "./access.token.ts";
import { composeFailure, composeSuccess, describeSettingsIssue } from "./api.envelope.ts";

type PagePlace = { address: string; pageAccess: PageAccess };

type AccessApiPlace = PagePlace & { readToken: TokenReader };

const STATUS_SEE_OTHER = 303;
const STATUS_BAD_REQUEST = 400;
const STATUS_UNAVAILABLE = 503;
const MS_PER_SECOND = 1000;
const CODE_LIFETIME_SECONDS = CODE_LIFETIME_MS / MS_PER_SECOND;
// why: the page is one document with hash screens, so its root is the only place to send it; a path such as //evil.example would redirect off this machine
const PAGE_ROOT = "/";
// why: a redirect keeps a chain cross-site, where the SameSite=Strict cookie is not sent and the guard refuses the page; a hop from this origin's own document makes the next load same-origin, and keeps a hash screen such as #/status
const SAME_ORIGIN_HOP = [
  "<!doctype html>",
  '<html lang="en">',
  '<head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>flex-patchbay</title></head>',
  `<body><script>location.replace("${PAGE_ROOT}" + location.hash)</script></body>`,
  "</html>",
  "",
].join("\n");

// why: the CLI holds the token from the user's vault and trades it here for a code it can put in the address it opens
function createAccessApi(place: AccessApiPlace): Hono {
  const api = new Hono();
  const port = new URL(place.address).port;

  api.get("/api/identity", (context) => proveIdentity(context, place.readToken, port));
  api.post("/api/page-codes", () => {
    const code = place.pageAccess.mintCode();
    const minted = composeSuccess("page-codes.create", {
      code,
      expiresInSeconds: CODE_LIFETIME_SECONDS,
    });

    return minted;
  });

  return api;
}

// why: the one /api route open without a credential; it answers only an HMAC of the caller's nonce, which reveals nothing that lets anyone in
async function proveIdentity(
  context: Context,
  readToken: TokenReader,
  port: string,
): Promise<Response> {
  const action = "identity.prove";
  const nonce = context.req.query("nonce");

  if (!isNonce(nonce)) {
    const invalid = composeFailure(action, context.req.path, {
      status: STATUS_BAD_REQUEST,
      code: "INVALID_INPUT",
      title: "The identity was not proven",
      detail: "nonce must be 16 to 64 base64url characters",
    });

    return invalid;
  }

  const token = await readToken();
  const response = token.isOk
    ? composeSuccess(action, { proof: composeIdentityProof(token.value, port, nonce) })
    : composeFailure(action, context.req.path, {
        ...describeSettingsIssue(token.error, STATUS_UNAVAILABLE, "UNAVAILABLE"),
        title: "The access token cannot be read",
      });

  return response;
}

// why: a valid code becomes an HttpOnly, SameSite=Strict cookie and leaves the address bar at once; an invalid one gets the same redirect without it, so the page shows how to get in
function createPageEntry(place: PagePlace): MiddlewareHandler {
  const cookieName = composePageCookieName(place.address);

  const entry: MiddlewareHandler = async (context, next) => {
    const code = context.req.query(CODE_PARAMETER);
    const path = context.req.path;
    const isPageRequest =
      context.req.method === "GET" && !path.startsWith("/api/") && !path.startsWith("/v1/");

    if (!isPageRequest || code === undefined) {
      await next();
      return;
    }

    const sessionId = place.pageAccess.redeemCode(code);
    const fetchSite = context.req.header("sec-fetch-site");
    const isCrossSite = fetchSite !== undefined && !ALLOWED_FETCH_SITES.has(fetchSite);

    // why: another site cannot hold a valid code, so a cross-site entry without one is refused as the guard refuses any other cross-site request
    if (isCrossSite && sessionId === undefined) {
      return refuseCrossSitePage(path);
    }

    if (sessionId !== undefined) {
      setCookie(context, cookieName, sessionId, { httpOnly: true, sameSite: "Strict", path: "/" });
    }

    context.header("cache-control", "no-store");
    const answer = isCrossSite
      ? context.html(SAME_ORIGIN_HOP)
      : context.redirect(PAGE_ROOT, STATUS_SEE_OTHER);

    return answer;
  };

  return entry;
}

export { createAccessApi, createPageEntry };
