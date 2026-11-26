import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Listening, listenApp } from "./app.server.ts";
import { createMemoryKeychain } from "./secret.fixtures.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import { probePort } from "./service.probe.ts";

const ANY_FREE_PORT = 0;

let directory: string;
const openServers: Listening[] = [];
const otherServers: http.Server[] = [];

beforeEach(async () => {
  directory = await createScratchFolder("probe");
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
    keychain: createMemoryKeychain(),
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
    const actual = await probePort({ port });

    expect(actual).toEqual(expected);
  });

  it("calls another program on the port other", async () => {
    const port = await startOtherProgram();

    const expected = { kind: "other" };
    const actual = await probePort({ port });

    expect(actual).toEqual(expected);
  });

  it("calls a closed port nothing", async () => {
    const port = await findClosedPort();

    const expected = { kind: "nothing" };
    const actual = await probePort({ port });

    expect(actual).toEqual(expected);
  });

  it("calls a proxy that takes the connection but answers too late silent, not another program", async () => {
    const slowFetch: typeof fetch = async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    };

    const expected = { kind: "silent" };
    const actual = await probePort({ port: 4180, fetch: slowFetch });

    expect(actual).toEqual(expected);
  });

  it("reads a session that hands no token as another program", async () => {
    const fakeFetch: typeof fetch = async () => Response.json({ ok: true, data: {} });

    const expected = { kind: "other" };
    const actual = await probePort({ port: 4180, fetch: fakeFetch });

    expect(actual).toEqual(expected);
  });
});
