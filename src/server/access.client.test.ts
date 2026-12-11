import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requestPageEntry } from "./access.client.ts";
import { createTokenReader } from "./access.token.ts";
import { type Listening, listenApp } from "./app.server.ts";
import { createMemoryKeychain } from "./secret.fixtures.ts";
import type { Keychain } from "./secret.keychain.ts";
import { createSecretVault } from "./secret.vault.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";

const ANY_FREE_PORT = 0;
const ENTRY_PATTERN = /^http:\/\/127\.0\.0\.1:\d+\/\?code=[\w-]{43}#\/status$/;

let directory: string;
let keychain: Keychain;
const openServers: Listening[] = [];

beforeEach(async () => {
  directory = await createScratchFolder("page-entry");
  keychain = createMemoryKeychain();
});

afterEach(async () => {
  await Promise.all(
    openServers.splice(0).map((server) => (server.isOk ? server.close() : undefined)),
  );
  await removeScratchFolder(directory);
});

async function startPatchbay(): Promise<{ address: string; token: string }> {
  const created = await createTokenReader(createSecretVault({ directory, keychain }))();
  const listening = await listenApp({
    settingsDirectory: directory,
    version: "0.9.0",
    port: ANY_FREE_PORT,
    environment: {},
    keychain,
  });
  openServers.push(listening);

  if (!listening.isOk || !created.isOk) {
    throw new Error("the test proxy did not start");
  }

  const started = { address: listening.address, token: created.value };

  return started;
}

describe("requestPageEntry", () => {
  it("trades this user's token for a one-time page address that keeps the screen", async () => {
    const { address, token } = await startPatchbay();

    const actual = await requestPageEntry(`${address}/#/status`, { readToken: async () => token });

    expect(actual).toMatch(ENTRY_PATTERN);
  });

  it("waits for the token a service just started writes", async () => {
    const { address, token } = await startPatchbay();
    const answers = [undefined, undefined, token];

    const actual = await requestPageEntry(`${address}/#/status`, {
      readToken: async () => answers.shift(),
      pause: async () => undefined,
    });

    expect(actual).toMatch(ENTRY_PATTERN);
  });

  it("gives up without a token, and with a token the proxy refuses", async () => {
    const { address } = await startPatchbay();
    const pauses: number[] = [];

    const actualWithout = await requestPageEntry(address, {
      readToken: async () => undefined,
      pause: async (milliseconds) => {
        pauses.push(milliseconds);
      },
    });
    const actualRefused = await requestPageEntry(address, {
      readToken: async () => "another-users-token",
    });

    const expectedPauseCount = 30;

    expect(actualWithout).toBeUndefined();
    expect(pauses).toHaveLength(expectedPauseCount);
    expect(actualRefused).toBeUndefined();
  });
});
