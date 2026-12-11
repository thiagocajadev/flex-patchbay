import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTokenReader, readAccessToken } from "./access.token.ts";
import { createMemoryKeychain } from "./secret.fixtures.ts";
import { createSecretVault } from "./secret.vault.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";

let directory: string;

beforeEach(async () => {
  directory = await createScratchFolder("token");
});

afterEach(async () => {
  await removeScratchFolder(directory);
});

describe("readAccessToken", () => {
  it("finds no token in a vault no proxy has opened, and creates none", async () => {
    const keychain = createMemoryKeychain();
    const vault = createSecretVault({ directory, keychain });

    const first = await readAccessToken(vault);
    const second = await readAccessToken(vault);

    const expected = { isOk: true, value: undefined };

    expect(first).toEqual(expected);
    expect(second).toEqual(expected);
    expect(keychain.entries.size).toBe(0);
  });

  it("reads the token the proxy created", async () => {
    const keychain = createMemoryKeychain();
    const created = await createTokenReader(createSecretVault({ directory, keychain }))();

    const actual = await readAccessToken(createSecretVault({ directory, keychain }));

    const expected = { isOk: true, value: created.isOk ? created.value : "" };

    expect(actual).toEqual(expected);
  });
});
