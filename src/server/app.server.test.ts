import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type Listening, listenApp } from "./app.server.ts";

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

function createTestApp(root = webRoot) {
  const app = createApp({
    settingsDirectory: directory,
    version: "0.4.0",
    address: "http://127.0.0.1:4180",
    webRoot: root,
    environment: {},
  });

  return app;
}

describe("listenApp", () => {
  it("listens on 127.0.0.1 and answers the proxy and the settings API", async () => {
    const listening = await listenApp({
      settingsDirectory: directory,
      version: "0.4.0",
      port: ANY_FREE_PORT,
      webRoot,
      environment: {},
    });
    openServers.push(listening);

    if (!listening.isOk) {
      throw new Error(listening.reason);
    }

    const models = await fetch(`${listening.address}/v1/models`);
    const server = (await (await fetch(`${listening.address}/api/server`)).json()) as {
      data: { version: string; address: string };
    };

    const expectedAddress = /^http:\/\/127\.0\.0\.1:\d+$/;
    const expectedStatus = 200;
    const expectedVersion = "0.4.0";

    expect(listening.address).toMatch(expectedAddress);
    expect(models.status).toBe(expectedStatus);
    expect(server.data.version).toBe(expectedVersion);
    expect(server.data.address).toBe(listening.address);
  });

  it("reports a port already in use with a fix", async () => {
    const first = await listenApp({
      settingsDirectory: directory,
      version: "0.4.0",
      port: ANY_FREE_PORT,
      environment: {},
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
  it("serves a built file with its content type", async () => {
    const app = createTestApp();

    const response = await app.request("/assets/app.js");

    const expectedType = "text/javascript; charset=utf-8";

    expect(response.headers.get("content-type")).toBe(expectedType);
  });

  it("serves index.html for a page path, so hash navigation can start anywhere", async () => {
    const app = createTestApp();

    const response = await app.request("/providers");
    const actualBody = await response.text();

    expect(actualBody).toContain("<title>page</title>");
  });

  it("never serves a file outside the page folder", async () => {
    const app = createTestApp();

    const response = await app.request("/..%2Fsecret.txt");
    const actualBody = await response.text();

    expect(actualBody).not.toContain("do not serve");
  });

  it("answers 503 with the build command when the page is not built", async () => {
    const app = createTestApp(path.join(directory, "missing"));

    const response = await app.request("/");
    const actualBody = await response.text();

    const expectedStatus = 503;

    expect(response.status).toBe(expectedStatus);
    expect(actualBody).toContain("npm run build");
  });

  it("answers an unknown API path with 404 instead of the page", async () => {
    const app = createTestApp();

    const response = await app.request("/api/nothing");

    const expectedStatus = 404;

    expect(response.status).toBe(expectedStatus);
  });
  it("answers a missing asset of a built page with 404, and an unknown API path in the envelope", async () => {
    const app = createTestApp();

    const asset = await app.request("/assets/gone.js");
    const api = await app.request("/api/nothing");
    const actualApi = (await api.json()) as {
      ok: boolean;
      error: { code: string; detail: string };
    };

    const expectedStatus = 404;

    expect(asset.status).toBe(expectedStatus);
    expect(actualApi).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(actualApi.error.detail).toContain("/api/nothing");
  });
});
