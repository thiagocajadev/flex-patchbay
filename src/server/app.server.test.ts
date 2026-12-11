import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPageAccess, type PageAccess } from "./access.page.ts";
import { composeIdentityProof } from "./access.proof.ts";
import { createTokenReader, readAccessToken } from "./access.token.ts";
import { createApp, type Listening, listenApp } from "./app.server.ts";
import type { AutostartState } from "./autostart.contract.ts";
import { createMemoryKeychain } from "./secret.fixtures.ts";
import type { Keychain } from "./secret.keychain.ts";
import { createSecretVault } from "./secret.vault.ts";

const ANY_FREE_PORT = 0;

let directory: string;
let webRoot: string;
let keychain: Keychain;
const openServers: Listening[] = [];

beforeEach(async () => {
  directory = await fileSystem.mkdtemp(path.join(os.tmpdir(), "flex-patchbay-app-"));
  keychain = createMemoryKeychain();
  // why: a vault reads the keychain once when it is built, so the key and token exist before any app's vault does, as they do when the CLI reads a running proxy's vault
  await createTokenReader(createSecretVault({ directory, keychain }))();
  webRoot = path.join(directory, "web");
  await fileSystem.mkdir(path.join(webRoot, "assets"), { recursive: true });
  await fileSystem.writeFile(
    path.join(webRoot, "index.html"),
    "<!doctype html><title>page</title>",
  );
  await fileSystem.writeFile(path.join(webRoot, "assets", "app.js"), "console.log(1);");
  await fileSystem.writeFile(path.join(directory, "secret.txt"), "do not serve");
});

afterEach(async () => {
  await Promise.all(
    openServers.splice(0).map((server) => (server.isOk ? server.close() : undefined)),
  );

  const target = await fileSystem.realpath(directory);
  const allowed = await fileSystem.realpath(os.tmpdir());

  if (!target.startsWith(`${allowed}${path.sep}`)) {
    throw new Error("test cleanup escaped the temporary directory");
  }

  await fileSystem.rm(target, { recursive: true, force: true });
});

const ADDRESS = "http://127.0.0.1:4180";

function createTestApp(root = webRoot, appKeychain = keychain) {
  const app = createApp({
    settingsDirectory: directory,
    version: "0.4.0",
    address: ADDRESS,
    webRoot: root,
    environment: {},
    homeDirectory: path.join(directory, "home"),
    keychain: appKeychain,
  });

  return app;
}

function local(route: string, init?: RequestInit): Request {
  const request = new Request(`${ADDRESS}${route}`, init);

  return request;
}

// why: the CLI reads the token from the user's vault, never over HTTP, so the tests do the same
async function readVaultToken(): Promise<string> {
  const token = await readAccessToken(createSecretVault({ directory, keychain }));

  if (!token.isOk || token.value === undefined) {
    throw new Error("the test vault holds no access token");
  }

  return token.value;
}

describe("listenApp", () => {
  it("listens on 127.0.0.1 and answers the proxy and the settings API with the token", async () => {
    const listening = await listenApp({
      settingsDirectory: directory,
      version: "0.4.0",
      port: ANY_FREE_PORT,
      webRoot,
      environment: {},
      keychain,
    });
    openServers.push(listening);

    if (!listening.isOk) {
      throw new Error(listening.reason);
    }

    const token = await readVaultToken();
    const models = await fetch(`${listening.address}/v1/models`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const server = (await (
      await fetch(`${listening.address}/api/server`, {
        headers: { "x-flex-patchbay-token": token },
      })
    ).json()) as { data: { version: string; address: string } };

    const expectedAddress = /^http:\/\/127\.0\.0\.1:\d+$/;
    const expectedStatus = 200;
    const expectedVersion = "0.4.0";

    expect(listening.address).toMatch(expectedAddress);
    expect(models.status).toBe(expectedStatus);
    expect(server.data.version).toBe(expectedVersion);
    expect(server.data.address).toBe(listening.address);
  });

  it("lists a wrong-token request on Status, but not one from another site", async () => {
    const app = createTestApp();
    const token = await readVaultToken();
    const body = JSON.stringify({ model: "fast", messages: [{ role: "user", content: "hi" }] });
    const headers = { "content-type": "application/json" };

    const wrongToken = await app.request(
      local("/v1/messages", {
        method: "POST",
        headers: { ...headers, authorization: "Bearer wrong-token" },
        body,
      }),
    );
    const fromOtherSite = await app.request(
      local("/v1/messages", {
        method: "POST",
        headers: { ...headers, authorization: `Bearer ${token}`, origin: "https://evil.example" },
        body,
      }),
    );
    const status = await app.request(
      local("/api/status", { headers: { "x-flex-patchbay-token": token } }),
    );
    const actualRequests = ((await status.json()) as { data: { requests: unknown[] } }).data
      .requests;

    const expectedRequests = [
      expect.objectContaining({
        protocol: "anthropic-messages",
        requestedModel: "",
        status: 401,
        detail: "the access token is missing or wrong",
      }),
    ];

    expect(wrongToken.status).toBe(401);
    expect(fromOtherSite.status).toBe(403);
    expect(actualRequests).toEqual(expectedRequests);
  });

  it("holds POST /api/autostart to the token and this machine's page", async () => {
    let autostartState: AutostartState = { state: "off" };
    const app = createApp({
      settingsDirectory: directory,
      version: "0.9.0",
      address: ADDRESS,
      webRoot,
      environment: {},
      homeDirectory: path.join(directory, "home"),
      keychain,
      service: {
        pid: 4242,
        mode: "service",
        startedAt: "2026-11-26T10:00:00.000Z",
        autostart: {
          read: async () => autostartState,
          enable: async () => {
            autostartState = { state: "on" };

            return { isOk: true, value: autostartState };
          },
          disable: async () => ({ isOk: true, value: { state: "off" } }),
        },
        onAutostartChange: () => undefined,
      },
    });
    const token = await readVaultToken();
    const body = JSON.stringify({ enabled: true });
    const headers = { "content-type": "application/json" };

    const withoutToken = await app.request(
      local("/api/autostart", { method: "POST", headers, body }),
    );
    const fromOtherSite = await app.request(
      local("/api/autostart", {
        method: "POST",
        headers: { ...headers, "x-flex-patchbay-token": token, origin: "https://evil.example" },
        body,
      }),
    );
    const fromPage = await app.request(
      local("/api/autostart", {
        method: "POST",
        headers: { ...headers, "x-flex-patchbay-token": token },
        body,
      }),
    );

    const expectedWithoutToken = 401;
    const expectedFromOtherSite = 403;
    const expectedFromPage = 200;
    const expectedState = { state: "on" };

    expect(withoutToken.status).toBe(expectedWithoutToken);
    expect(fromOtherSite.status).toBe(expectedFromOtherSite);
    expect(fromPage.status).toBe(expectedFromPage);
    expect(autostartState).toEqual(expectedState);
  });

  it("holds POST /api/restart and /api/cooldowns/end to the token and this machine's page", async () => {
    const restarts: string[] = [];
    const pageAccess = createPageAccess();
    const app = createApp({
      settingsDirectory: directory,
      version: "0.17.0",
      address: ADDRESS,
      webRoot,
      environment: {},
      homeDirectory: path.join(directory, "home"),
      keychain,
      pageAccess,
      service: {
        pid: 4242,
        mode: "service",
        startedAt: "2026-12-10T10:00:00.000Z",
        autostart: {
          read: async () => ({ state: "off" }),
          enable: async () => ({ isOk: true, value: { state: "on" } }),
          disable: async () => ({ isOk: true, value: { state: "off" } }),
        },
        onAutostartChange: () => undefined,
        restart: () => restarts.push("restart"),
      },
    });
    const token = await readVaultToken();
    const sessionId = pageAccess.redeemCode(pageAccess.mintCode()) ?? "";
    const json = { "content-type": "application/json" };
    const endBody = JSON.stringify({ provider: "zai" });
    const sendBoth = async (headers: Record<string, string>) => {
      const restart = await app.request(local("/api/restart", { method: "POST", headers }));
      const end = await app.request(
        local("/api/cooldowns/end", {
          method: "POST",
          headers: { ...json, ...headers },
          body: endBody,
        }),
      );
      const statuses = [restart.status, end.status];

      return statuses;
    };

    const withoutToken = await sendBoth({});
    const fromOtherSite = await sendBoth({
      "x-flex-patchbay-token": token,
      origin: "https://evil.example",
    });
    const crossSiteFetch = await sendBoth({
      "x-flex-patchbay-token": token,
      "sec-fetch-site": "cross-site",
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const restartsWhileRefused = restarts.length;
    const fromPage = await sendBoth({ "x-flex-patchbay-token": token });
    const fromPageSession = await sendBoth({ cookie: `flex-patchbay-4180=${sessionId}` });
    const crossSiteWithSession = await sendBoth({
      cookie: `flex-patchbay-4180=${sessionId}`,
      "sec-fetch-site": "cross-site",
    });
    await new Promise((resolve) => setTimeout(resolve, 300));

    const expectedWithoutToken = [401, 401];
    const expectedFromOtherSite = [403, 403];
    const expectedFromPage = [202, 200];

    expect(withoutToken).toEqual(expectedWithoutToken);
    expect(fromOtherSite).toEqual(expectedFromOtherSite);
    expect(crossSiteFetch).toEqual(expectedFromOtherSite);
    expect(restartsWhileRefused).toBe(0);
    expect(fromPage).toEqual(expectedFromPage);
    expect(fromPageSession).toEqual(expectedFromPage);
    expect(crossSiteWithSession).toEqual(expectedFromOtherSite);
    expect(restarts).toEqual(["restart", "restart"]);
  });

  it("reports a port already in use with a fix", async () => {
    const first = await listenApp({
      settingsDirectory: directory,
      version: "0.4.0",
      port: ANY_FREE_PORT,
      environment: {},
      keychain: createMemoryKeychain(),
    });
    openServers.push(first);

    if (!first.isOk) {
      throw new Error(first.reason);
    }

    const port = Number(new URL(first.address).port);
    const second = await listenApp({
      settingsDirectory: directory,
      version: "0.4.0",
      port,
      environment: {},
      keychain: createMemoryKeychain(),
    });
    openServers.push(second);

    const expected = {
      isOk: false,
      reason: `port ${port} on 127.0.0.1 is already in use`,
      fix: "stop the program that uses it, or start with --port <number>",
    };

    expect(second).toEqual(expected);
  });
});

describe("createApp page", () => {
  it("serves a built file with its content type and refuses to be framed", async () => {
    const app = createTestApp();

    const response = await app.request(local("/assets/app.js"));

    const expectedType = "text/javascript; charset=utf-8";

    expect(response.headers.get("content-type")).toBe(expectedType);
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });

  it("serves index.html for a page path, so hash navigation can start anywhere", async () => {
    const app = createTestApp();

    const response = await app.request(local("/providers"));
    const actualBody = await response.text();

    expect(actualBody).toContain("<title>page</title>");
  });

  it("never serves a file outside the page folder", async () => {
    const app = createTestApp();

    const response = await app.request(local("/..%2Fsecret.txt"));
    const actualBody = await response.text();

    expect(actualBody).not.toContain("do not serve");
  });

  it("answers 503 with the build command when the page is not built", async () => {
    const app = createTestApp(path.join(directory, "missing"));

    const response = await app.request(local("/"));
    const actualBody = await response.text();

    const expectedStatus = 503;

    expect(response.status).toBe(expectedStatus);
    expect(actualBody).toContain("npm run build");
  });

  it("answers a missing asset of a built page with 404, and an unknown API path in the envelope", async () => {
    const app = createTestApp();
    const token = await readVaultToken();

    const asset = await app.request(local("/assets/gone.js"));
    const api = await app.request(
      local("/api/nothing", { headers: { "x-flex-patchbay-token": token } }),
    );
    const actualApi = (await api.json()) as {
      ok: boolean;
      error: { code: string; detail: string };
    };

    const expectedStatus = 404;

    expect(asset.status).toBe(expectedStatus);
    expect(api.status).toBe(expectedStatus);
    expect(actualApi).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(actualApi.error.detail).toContain("/api/nothing");
  });
});

describe("access guard", () => {
  it("refuses a text/plain POST from another page and writes no harness file", async () => {
    const app = createTestApp();
    const settingsFile = path.join(directory, "home", ".claude", "settings.json");

    const fromPage = await app.request(
      local("/api/harnesses/claude-code/connect", {
        method: "POST",
        headers: { "content-type": "text/plain", origin: "https://evil.example" },
        body: "{}",
      }),
    );
    const withoutToken = await app.request(
      local("/api/harnesses/claude-code/connect", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "{}",
      }),
    );
    const hasFile = await fileSystem.stat(settingsFile).then(
      () => true,
      () => false,
    );

    const expectedForeign = 403;
    const expectedMissing = 401;

    expect(fromPage.status).toBe(expectedForeign);
    expect(withoutToken.status).toBe(expectedMissing);
    expect(hasFile).toBe(false);
  });

  it("refuses a Host that is not this loopback address, which is DNS rebinding", async () => {
    const app = createTestApp();

    const response = await app.request(new Request("http://evil.example:4180/api/session"));

    const expectedStatus = 403;

    expect(response.status).toBe(expectedStatus);
  });

  it("refuses a request the browser marks as coming from another site", async () => {
    const app = createTestApp();

    const response = await app.request(
      local("/api/session", { headers: { "sec-fetch-site": "same-site" } }),
    );

    const expectedStatus = 403;

    expect(response.status).toBe(expectedStatus);
  });

  it("answers a proxy call without the token in the protocol of its caller", async () => {
    const app = createTestApp();

    const anthropic = await app.request(
      local("/v1/messages", { method: "POST", headers: { "x-api-key": "flex-patchbay" } }),
    );
    const openai = await app.request(local("/v1/models"));
    const actualAnthropic = (await anthropic.json()) as { type: string; error: { type: string } };
    const actualOpenAi = (await openai.json()) as { error: { code: string } };

    const expectedStatus = 401;

    expect(anthropic.status).toBe(expectedStatus);
    expect(actualAnthropic).toMatchObject({
      type: "error",
      error: { type: "authentication_error" },
    });
    expect(openai.status).toBe(expectedStatus);
    expect(actualOpenAi.error.code).toBe("unauthorized");
  });

  it("accepts the token as a bearer or as x-api-key", async () => {
    const app = createTestApp();
    const token = await readVaultToken();

    const bearer = await app.request(
      local("/v1/models", { headers: { authorization: `Bearer ${token}` } }),
    );
    const apiKey = await app.request(local("/v1/models", { headers: { "x-api-key": token } }));

    const expectedStatus = 200;

    expect(bearer.status).toBe(expectedStatus);
    expect(apiKey.status).toBe(expectedStatus);
  });

  it("keeps the token it created across restarts", async () => {
    const freshDirectory = path.join(directory, "fresh");
    const freshKeychain = createMemoryKeychain();
    const startApp = () =>
      createApp({
        settingsDirectory: freshDirectory,
        version: "0.4.0",
        address: ADDRESS,
        webRoot,
        environment: {},
        homeDirectory: path.join(freshDirectory, "home"),
        keychain: freshKeychain,
      });

    await fileSystem.mkdir(freshDirectory);
    await startApp().request(local("/v1/models"));
    const stored = await readAccessToken(
      createSecretVault({ directory: freshDirectory, keychain: freshKeychain }),
    );
    const token = stored.isOk ? (stored.value ?? "") : "";
    const afterRestart = await startApp().request(
      local("/v1/models", { headers: { authorization: `Bearer ${token}` } }),
    );

    const expectedMinimumLength = 40;
    const expectedStatus = 200;

    expect(token.length).toBeGreaterThanOrEqual(expectedMinimumLength);
    expect(afterRestart.status).toBe(expectedStatus);
  });
});

describe("cancellation", () => {
  it.each([
    ["/v1/chat/completions", true],
    ["/v1/chat/completions", false],
    ["/v1/messages", true],
  ])(
    "aborts the upstream request when the harness disconnects (%s, stream %s)",
    async (endpoint, isStream) => {
      await fileSystem.writeFile(
        path.join(directory, "settings.json"),
        JSON.stringify({
          version: 1,
          providers: [],
          routes: [{ model: "fast", chain: [{ provider: "zai", model: "llama" }] }],
        }),
      );
      let markStarted: () => void = () => undefined;
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      const upstreamAborted = new Promise<boolean>((resolve) => {
        const transport = {
          fetch: (async (_url: string | URL | Request, init?: RequestInit) => {
            markStarted();
            init?.signal?.addEventListener("abort", () => resolve(true));

            return new Promise<Response>(() => undefined);
          }) as typeof fetch,
        };

        void listenApp({
          settingsDirectory: directory,
          version: "0.4.0",
          port: ANY_FREE_PORT,
          environment: { ZAI_API_KEY: "test-zai-key" },
          keychain,
          transport,
        }).then(async (listening) => {
          openServers.push(listening);

          if (!listening.isOk) {
            throw new Error(listening.reason);
          }

          const token = await readVaultToken();
          const harness = new AbortController();

          void fetch(`${listening.address}${endpoint}`, {
            method: "POST",
            signal: harness.signal,
            headers: {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              model: "fast",
              stream: isStream,
              max_tokens: 64,
              messages: [{ role: "user", content: "Hello" }],
            }),
          }).catch(() => undefined);
          await started;
          harness.abort();
        });
      });

      const actual = await upstreamAborted;

      expect(actual).toBe(true);
    },
  );
});

describe("access guard, review follow-ups", () => {
  it("refuses Origin null and never sends a CORS header", async () => {
    const app = createTestApp();

    const response = await app.request(local("/api/session", { headers: { origin: "null" } }));
    const allowed = await app.request(local("/api/session"));

    expect(response.status).toBe(403);
    expect(allowed.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("reads x-api-key when the bearer is empty", async () => {
    const app = createTestApp();
    const token = await readVaultToken();

    const response = await app.request(
      local("/v1/models", { headers: { authorization: "Bearer ", "x-api-key": token } }),
    );

    expect(response.status).toBe(200);
  });

  it("shows only a masked token in the harness preview", async () => {
    const app = createTestApp();
    const token = await readVaultToken();

    const response = await app.request(
      local("/api/harnesses/codex/preview", {
        method: "POST",
        headers: { "x-flex-patchbay-token": token, "content-type": "application/json" },
        body: JSON.stringify({ model: "fast" }),
      }),
    );
    const actualText = await response.text();

    expect(response.status).toBe(200);
    expect(actualText).not.toContain(token);
    expect(actualText).toContain(`••••${token.slice(-4)}`);
  });
});

describe("access per OS user", () => {
  const TOKEN_HEADER = "x-flex-patchbay-token";

  async function mintPageCode(app: ReturnType<typeof createApp>, token: string): Promise<string> {
    const response = await app.request(
      local("/api/page-codes", { method: "POST", headers: { [TOKEN_HEADER]: token } }),
    );
    const body = (await response.json()) as { data: { code: string } };
    const { code } = body.data;

    return code;
  }

  function readPageCookie(entry: Response): string {
    const cookie = entry.headers.get("set-cookie")?.split(";").at(0) ?? "";

    return cookie;
  }

  function createAppWith(pageAccess: PageAccess, appKeychain = keychain) {
    const app = createApp({
      settingsDirectory: directory,
      version: "0.4.0",
      address: ADDRESS,
      webRoot,
      environment: {},
      homeDirectory: path.join(directory, "home"),
      keychain: appKeychain,
      pageAccess,
    });

    return app;
  }

  it("hands the access token to no caller without a credential", async () => {
    const app = createTestApp();
    const token = await readVaultToken();

    const anonymous = await app.request(local("/api/session"));
    const wrongToken = await app.request(
      local("/api/session", { headers: { [TOKEN_HEADER]: "wrong-token" } }),
    );
    const actualBody = await anonymous.text();

    const expectedStatus = 401;

    expect(anonymous.status).toBe(expectedStatus);
    expect(wrongToken.status).toBe(expectedStatus);
    expect(actualBody).not.toContain(token);
  });

  it("lets the page in through a one-time code and serves it the token", async () => {
    const app = createTestApp();
    const token = await readVaultToken();
    const code = await mintPageCode(app, token);

    const entry = await app.request(local(`/?code=${code}`));
    const cookie = readPageCookie(entry);
    const session = await app.request(local("/api/session", { headers: { cookie } }));
    const settings = await app.request(local("/api/settings", { headers: { cookie } }));
    const actualSession = (await session.json()) as { data: { token: string } };
    const actualAttributes = entry.headers.get("set-cookie") ?? "";

    const expectedEntryStatus = 303;
    const expectedLocation = "/";
    const expectedCookieName = /^flex-patchbay-4180=/;
    const expectedStatus = 200;

    expect(entry.status).toBe(expectedEntryStatus);
    expect(entry.headers.get("location")).toBe(expectedLocation);
    expect(cookie).toMatch(expectedCookieName);
    expect(actualAttributes).toContain("HttpOnly");
    expect(actualAttributes).toContain("SameSite=Strict");
    expect(session.status).toBe(expectedStatus);
    expect(actualSession.data.token).toBe(token);
    expect(settings.status).toBe(expectedStatus);
  });

  it("lets in a top-level entry from the owner-only file:// redirect, through a same-origin hop", async () => {
    const pageAccess = createPageAccess();
    const app = createAppWith(pageAccess);
    const navigation = {
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "navigate",
      "sec-fetch-dest": "document",
    };

    const entry = await app.request(
      local(`/?code=${pageAccess.mintCode()}`, { headers: navigation }),
    );
    const cookie = readPageCookie(entry);
    const actualHop = await entry.text();
    const server = await app.request(local("/api/server", { headers: { cookie } }));

    expect(entry.status).toBe(200);
    expect(entry.headers.get("cache-control")).toBe("no-store");
    expect(entry.headers.get("x-frame-options")).toBe("DENY");
    expect(actualHop).toContain('location.replace("/" + location.hash)');
    expect(cookie).toMatch(/^flex-patchbay-4180=/);
    expect(server.status).toBe(200);
  });

  it("refuses every other request from another site, a guessed code included", async () => {
    const pageAccess = createPageAccess();
    const app = createAppWith(pageAccess);
    const navigation = {
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "navigate",
      "sec-fetch-dest": "document",
    };

    const guessed = await app.request(local("/?code=guessed", { headers: navigation }));
    const withoutCode = await app.request(local("/", { headers: navigation }));
    const framed = await app.request(
      local(`/?code=${pageAccess.mintCode()}`, {
        headers: { ...navigation, "sec-fetch-dest": "iframe" },
      }),
    );
    const fetched = await app.request(
      local(`/?code=${pageAccess.mintCode()}`, {
        headers: { ...navigation, "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" },
      }),
    );
    const api = await app.request(
      local(`/api/settings?code=${pageAccess.mintCode()}`, { headers: navigation }),
    );
    const encoded = await app.request(
      local(`/%61pi/settings?code=${pageAccess.mintCode()}`, { headers: navigation }),
    );
    const actualStatuses = [guessed, withoutCode, framed, fetched, api, encoded].map(
      (answer) => answer.status,
    );
    const actualCookies = [guessed, framed, fetched].map((answer) =>
      answer.headers.get("set-cookie"),
    );

    expect(actualStatuses).toEqual([403, 403, 403, 403, 403, 403]);
    expect(actualCookies).toEqual([null, null, null]);
  });

  it("refuses a code used twice or after it expires", async () => {
    let now = 0;
    const pageAccess = createPageAccess({ now: () => now });
    const app = createAppWith(pageAccess);
    const usedCode = pageAccess.mintCode();
    const lateCode = pageAccess.mintCode();

    await app.request(local(`/?code=${usedCode}`));
    const reused = await app.request(local(`/?code=${usedCode}`));
    now += 121_000;
    const late = await app.request(local(`/?code=${lateCode}`));

    const expectedStatus = 303;

    expect(reused.status).toBe(expectedStatus);
    expect(reused.headers.get("set-cookie")).toBeNull();
    expect(late.headers.get("set-cookie")).toBeNull();
  });

  it("sends the page back to its own address, never to a host written in the path", async () => {
    const pageAccess = createPageAccess();
    const app = createAppWith(pageAccess);

    const entry = await app.request(local(`//evil.example/?code=${pageAccess.mintCode()}`));

    const expectedLocation = "/";

    expect(entry.headers.get("location")).toBe(expectedLocation);
  });

  it("refuses the page cookie on a request from another site or another local port", async () => {
    const pageAccess = createPageAccess();
    const app = createAppWith(pageAccess);
    const cookie = readPageCookie(await app.request(local(`/?code=${pageAccess.mintCode()}`)));
    const write = { method: "PUT", body: JSON.stringify({ routes: [] }) };

    const fromOtherSite = await app.request(
      local("/api/routes", {
        ...write,
        headers: { cookie, origin: "https://evil.example", "content-type": "application/json" },
      }),
    );
    const fromOtherPort = await app.request(
      local("/api/routes", {
        ...write,
        headers: {
          cookie,
          origin: "http://127.0.0.1:5173",
          "sec-fetch-site": "same-site",
          "content-type": "application/json",
        },
      }),
    );

    const expectedStatus = 403;

    expect(fromOtherSite.status).toBe(expectedStatus);
    expect(fromOtherPort.status).toBe(expectedStatus);
  });

  it("ends page sessions when the proxy restarts, and reads no cookie named for another port", async () => {
    const pageAccess = createPageAccess();
    const app = createAppWith(pageAccess);
    const cookie = readPageCookie(await app.request(local(`/?code=${pageAccess.mintCode()}`)));
    const otherPortCookie = cookie.replace("flex-patchbay-4180=", "flex-patchbay-4199=");

    const afterRestart = await createTestApp().request(
      local("/api/session", { headers: { cookie } }),
    );
    const otherPort = await app.request(
      local("/api/session", { headers: { cookie: otherPortCookie } }),
    );

    const expectedStatus = 401;

    expect(afterRestart.status).toBe(expectedStatus);
    expect(otherPort.status).toBe(expectedStatus);
  });

  it("proves its identity to anyone without handing out the token", async () => {
    const app = createTestApp();
    const token = await readVaultToken();
    const nonce = "probe-nonce-0123456789";

    const identity = await app.request(local(`/api/identity?nonce=${nonce}`));
    const badNonce = await app.request(local("/api/identity?nonce=short"));
    const actualText = await identity.text();
    const actualProof = (JSON.parse(actualText) as { data: { proof: string } }).data.proof;

    const expectedProof = composeIdentityProof(token, "4180", nonce);
    const expectedBadStatus = 400;

    expect(actualProof).toBe(expectedProof);
    expect(actualText).not.toContain(token);
    expect(badNonce.status).toBe(expectedBadStatus);
  });

  it("refuses another user's token, since each user's vault holds its own", async () => {
    const otherDirectory = path.join(directory, "other-user");
    await fileSystem.mkdir(otherDirectory);
    const otherUsersApp = createApp({
      settingsDirectory: otherDirectory,
      version: "0.4.0",
      address: ADDRESS,
      webRoot,
      environment: {},
      homeDirectory: path.join(otherDirectory, "home"),
      keychain: createMemoryKeychain(),
    });
    const token = await readVaultToken();

    const api = await otherUsersApp.request(
      local("/api/server", { headers: { [TOKEN_HEADER]: token } }),
    );
    const proxy = await otherUsersApp.request(
      local("/v1/models", { headers: { authorization: `Bearer ${token}` } }),
    );

    const expectedStatus = 401;

    expect(api.status).toBe(expectedStatus);
    expect(proxy.status).toBe(expectedStatus);
  });
});
