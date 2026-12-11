import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { composeIdentityProof } from "./access.proof.ts";
import { createTokenReader } from "./access.token.ts";
import { type Listening, listenApp } from "./app.server.ts";
import { createMemoryKeychain } from "./secret.fixtures.ts";
import type { Keychain } from "./secret.keychain.ts";
import { createSecretVault } from "./secret.vault.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import { probePort } from "./service.probe.ts";

const ANY_FREE_PORT = 0;

let directory: string;
let keychain: Keychain;
let token: string;
const openServers: Listening[] = [];
const otherServers: http.Server[] = [];

beforeEach(async () => {
  directory = await createScratchFolder("probe");
  keychain = createMemoryKeychain();
  const created = await createTokenReader(createSecretVault({ directory, keychain }))();
  token = created.isOk ? created.value : "";
});

afterEach(async () => {
  await Promise.all(
    openServers.splice(0).map((server) => (server.isOk ? server.close() : undefined)),
  );
  await Promise.all(
    otherServers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
  await removeScratchFolder(directory);
});

async function startPatchbay(): Promise<number> {
  const listening = await listenApp({
    settingsDirectory: directory,
    version: "0.9.0",
    port: ANY_FREE_PORT,
    environment: {},
    keychain,
  });
  openServers.push(listening);

  if (!listening.isOk) {
    throw new Error(listening.reason);
  }

  const port = Number(new URL(listening.address).port);

  return port;
}

async function startOtherProgram(): Promise<number> {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<html>another program</html>");
  });
  otherServers.push(server);
  await new Promise<void>((resolve) => server.listen(ANY_FREE_PORT, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;

  return port;
}

async function findClosedPort(): Promise<number> {
  const port = await startOtherProgram();
  const server = otherServers.pop();

  await new Promise((resolve) => server?.close(resolve));

  return port;
}

describe("probePort", () => {
  it("recognizes a flex-patchbay and reads its version and address", async () => {
    const port = await startPatchbay();

    const expected = {
      kind: "patchbay",
      facts: expect.objectContaining({
        version: "0.9.0",
        address: `http://127.0.0.1:${port}`,
      }),
    };
    const actual = await probePort({ port, token });

    expect(actual).toEqual(expected);
  });

  it("calls another program on the port other", async () => {
    const port = await startOtherProgram();

    const expected = { kind: "other" };
    const actual = await probePort({ port, token });

    expect(actual).toEqual(expected);
  });

  it("calls a closed port nothing", async () => {
    const port = await findClosedPort();

    const expected = { kind: "nothing" };
    const actual = await probePort({ port, token });

    expect(actual).toEqual(expected);
  });

  it("calls a proxy that takes the connection but answers too late silent, not another program", async () => {
    const slowFetch: typeof fetch = async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    };

    const expected = { kind: "silent" };
    const actual = await probePort({ port: 4180, token, fetch: slowFetch });

    expect(actual).toEqual(expected);
  });

  it("calls a flex-patchbay that refuses this user's token foreign", async () => {
    const port = await startPatchbay();

    const expected = { kind: "foreign" };
    const actualWrong = await probePort({ port, token: "another-users-token" });
    const actualMissing = await probePort({ port, token: undefined });

    expect(actualWrong).toEqual(expected);
    expect(actualMissing).toEqual(expected);
  });

  it("calls a JSON answer without a version, or a 401 in another shape, another program", async () => {
    const withoutFacts: typeof fetch = async () => Response.json({ ok: true, data: {} });
    const otherRefusal: typeof fetch = async () =>
      Response.json({ message: "login required" }, { status: 401 });

    const expected = { kind: "other" };
    const actualWithoutFacts = await probePort({ port: 4180, token, fetch: withoutFacts });
    const actualOtherRefusal = await probePort({ port: 4180, token, fetch: otherRefusal });

    expect(actualWithoutFacts).toEqual(expected);
    expect(actualOtherRefusal).toEqual(expected);
  });

  it("never sends the token to a listener that cannot prove it holds it", async () => {
    const sent: (string | null)[] = [];
    const mimic: typeof fetch = async (_input, init) => {
      sent.push(new Headers(init?.headers).get("x-flex-patchbay-token"));

      return Response.json({ ok: true, data: { proof: "made-up-proof" } });
    };

    const actual = await probePort({ port: 4180, token, fetch: mimic });

    const expected = { kind: "foreign" };
    const expectedSent = [null];

    expect(actual).toEqual(expected);
    expect(sent).toEqual(expectedSent);
  });

  it("refuses a proof made for another port, so a listener cannot relay this user's proxy", async () => {
    const nonce = "relay-nonce-0123456789";
    const sent: (string | null)[] = [];
    const relay: typeof fetch = async (_input, init) => {
      sent.push(new Headers(init?.headers).get("x-flex-patchbay-token"));

      return Response.json({
        ok: true,
        data: { proof: composeIdentityProof(token, "4181", nonce) },
      });
    };

    const actual = await probePort({ port: 4180, token, nonce, fetch: relay });

    const expected = { kind: "foreign" };
    const expectedSent = [null];

    expect(actual).toEqual(expected);
    expect(sent).toEqual(expectedSent);
  });

  it("recognizes a proxy before 0.17.0 by the token it hands out, without sending its own", async () => {
    const asked: { path: string; sentToken: string | null }[] = [];
    const legacyProxy = (handedToken: string): typeof fetch =>
      (async (input, init) => {
        const path = new URL(String(input)).pathname;

        asked.push({ path, sentToken: new Headers(init?.headers).get("x-flex-patchbay-token") });

        if (path === "/api/identity") {
          return Response.json({ ok: false, error: { code: "UNAUTHORIZED" } }, { status: 401 });
        }

        if (path === "/api/session") {
          return Response.json({ ok: true, data: { token: handedToken } });
        }

        return Response.json({
          ok: true,
          data: { version: "0.16.0", address: "http://127.0.0.1:4180" },
        });
      }) as typeof fetch;

    const actualOwn = await probePort({ port: 4180, token, fetch: legacyProxy(token) });
    const actualOther = await probePort({
      port: 4180,
      token,
      fetch: legacyProxy("another-users-token"),
    });

    const expectedOwn = {
      kind: "patchbay",
      facts: expect.objectContaining({ version: "0.16.0" }),
    };
    const expectedOther = { kind: "foreign" };
    const expectedAsked = [
      { path: "/api/identity", sentToken: null },
      { path: "/api/session", sentToken: null },
      { path: "/api/server", sentToken: token },
      { path: "/api/identity", sentToken: null },
      { path: "/api/session", sentToken: null },
    ];

    expect(actualOwn).toEqual(expectedOwn);
    expect(actualOther).toEqual(expectedOther);
    expect(asked).toEqual(expectedAsked);
  });
});
