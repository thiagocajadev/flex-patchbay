import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type Listening, listenApp } from "./app.server.ts";
import type { AutostartState } from "./autostart.contract.ts";
import { createMemoryKeychain } from "./secret.fixtures.ts";

const ANY_FREE_PORT = 0;

let directory: string;
let webRoot: string;
const openServers: Listening[] = [];

beforeEach(async () => {
  directory = await fileSystem.mkdtemp(path.join(os.tmpdir(), "flex-patchbay-app-"));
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

function createTestApp(root = webRoot, keychain = createMemoryKeychain()) {
  const app = createApp({
    settingsDirectory: directory,
    version: "0.4.0",
    address: ADDRESS,
    webRoot: root,
    environment: {},
    homeDirectory: path.join(directory, "home"),
    keychain,
  });

  return app;
}

function local(route: string, init?: RequestInit): Request {
  const request = new Request(`${ADDRESS}${route}`, init);

  return request;
}

async function readSessionToken(app: ReturnType<typeof createApp>): Promise<string> {
  const response = await app.request(local("/api/session"));
  const body = (await response.json()) as { data: { token: string } };
  const { token } = body.data;

  return token;
}

describe("listenApp", () => {
  it("listens on 127.0.0.1 and answers the proxy and the settings API with the token", async () => {
    const listening = await listenApp({
      settingsDirectory: directory,
      version: "0.4.0",
      port: ANY_FREE_PORT,
      webRoot,
      environment: {},
      keychain: createMemoryKeychain(),
    });
    openServers.push(listening);

    if (!listening.isOk) {
      throw new Error(listening.reason);
    }

    const session = (await (await fetch(`${listening.address}/api/session`)).json()) as {
      data: { token: string };
    };
    const { token } = session.data;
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
    const token = await readSessionToken(app);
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
      keychain: createMemoryKeychain(),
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
    const token = await readSessionToken(app);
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
    const app = createApp({
      settingsDirectory: directory,
      version: "0.17.0",
      address: ADDRESS,
      webRoot,
      environment: {},
      homeDirectory: path.join(directory, "home"),
      keychain: createMemoryKeychain(),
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
    const token = await readSessionToken(app);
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
    await new Promise((resolve) => setTimeout(resolve, 300));

    const expectedWithoutToken = [401, 401];
    const expectedFromOtherSite = [403, 403];
    const expectedFromPage = [202, 200];

    expect(withoutToken).toEqual(expectedWithoutToken);
    expect(fromOtherSite).toEqual(expectedFromOtherSite);
    expect(crossSiteFetch).toEqual(expectedFromOtherSite);
    expect(restartsWhileRefused).toBe(0);
    expect(fromPage).toEqual(expectedFromPage);
    expect(restarts).toEqual(["restart"]);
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
    const token = await readSessionToken(app);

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
    const token = await readSessionToken(app);

    const bearer = await app.request(
      local("/v1/models", { headers: { authorization: `Bearer ${token}` } }),
    );
    const apiKey = await app.request(local("/v1/models", { headers: { "x-api-key": token } }));

    const expectedStatus = 200;

    expect(bearer.status).toBe(expectedStatus);
    expect(apiKey.status).toBe(expectedStatus);
  });

  it("keeps the same token across restarts", async () => {
    const keychain = createMemoryKeychain();

    const first = await readSessionToken(createTestApp(webRoot, keychain));
    const second = await readSessionToken(createTestApp(webRoot, keychain));

    const expectedMinimumLength = 40;

    expect(first.length).toBeGreaterThanOrEqual(expectedMinimumLength);
    expect(second).toBe(first);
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
          keychain: createMemoryKeychain(),
          transport,
        }).then(async (listening) => {
          openServers.push(listening);

          if (!listening.isOk) {
            throw new Error(listening.reason);
          }

          const session = (await (await fetch(`${listening.address}/api/session`)).json()) as {
            data: { token: string };
          };
          const harness = new AbortController();

          void fetch(`${listening.address}${endpoint}`, {
            method: "POST",
            signal: harness.signal,
            headers: {
              authorization: `Bearer ${session.data.token}`,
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
    const token = await readSessionToken(app);

    const response = await app.request(
      local("/v1/models", { headers: { authorization: "Bearer ", "x-api-key": token } }),
    );

    expect(response.status).toBe(200);
  });

  it("shows only a masked token in the harness preview", async () => {
    const app = createTestApp();
    const token = await readSessionToken(app);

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
