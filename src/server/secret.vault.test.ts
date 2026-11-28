import { execFile } from "node:child_process";
import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBrokenKeychain, createMemoryKeychain } from "./secret.fixtures.ts";
import { createSecretVault } from "./secret.vault.ts";
import { createKeyStore } from "./settings.key-store.ts";

const SAMPLE_KEY = "gsk_live_0123456789abcdef";
const runFile = promisify(execFile);

let directory: string;

beforeEach(async () => {
  directory = await fileSystem.mkdtemp(path.join(os.tmpdir(), "flex-patchbay-vault-"));
});

afterEach(async () => {
  const target = await fileSystem.realpath(directory);
  const allowed = await fileSystem.realpath(os.tmpdir());

  if (!target.startsWith(`${allowed}${path.sep}`)) {
    throw new Error("test cleanup escaped the temporary directory");
  }

  await fileSystem.rm(target, { recursive: true, force: true });
});

describe("secret vault", () => {
  it("encrypts the contents under a key kept in the keychain", async () => {
    const keychain = createMemoryKeychain();
    const vault = createSecretVault({ directory, keychain });

    await vault.change((contents) => ({ ...contents, keys: { ZAI_API_KEY: SAMPLE_KEY } }));
    const sealedText = await fileSystem.readFile(path.join(directory, "secrets.enc"), "utf8");
    const reopened = await createSecretVault({ directory, keychain }).read();
    const expectedContents = { isOk: true, value: { keys: { ZAI_API_KEY: SAMPLE_KEY } } };

    expect(vault.storage).toBe("keychain");
    expect(keychain.entries.size).toBe(1);
    expect(sealedText).not.toContain(SAMPLE_KEY);
    expect(reopened).toEqual(expectedContents);
  });

  it("refuses to read an encrypted file whose key left the keychain", async () => {
    await createSecretVault({ directory, keychain: createMemoryKeychain() }).change((contents) => ({
      ...contents,
      keys: { ZAI_API_KEY: SAMPLE_KEY },
    }));

    const actual = await createSecretVault({ directory, keychain: createMemoryKeychain() }).read();

    expect(actual).toMatchObject({
      isOk: false,
      error: { reason: expect.stringContaining("missing") },
    });
  });

  it("refuses a file that was changed after it was sealed", async () => {
    const keychain = createMemoryKeychain();
    const file = path.join(directory, "secrets.enc");
    await createSecretVault({ directory, keychain }).change((contents) => ({
      ...contents,
      keys: { ZAI_API_KEY: SAMPLE_KEY },
    }));
    const sealed = JSON.parse(await fileSystem.readFile(file, "utf8"));
    await fileSystem.writeFile(
      file,
      JSON.stringify({ ...sealed, tag: Buffer.alloc(16).toString("base64") }),
    );

    const actual = await createSecretVault({ directory, keychain }).read();

    expect(actual).toMatchObject({
      isOk: false,
      error: { reason: "the file cannot be decrypted" },
    });
  });

  it("falls back to a private plain file when the keychain is not available", async () => {
    const vault = createSecretVault({ directory, keychain: createBrokenKeychain() });

    const saved = await vault.change((contents) => ({ ...contents, accessToken: "token-value" }));
    const actual = await vault.read();

    expect(vault.storage).toBe("file");
    expect(saved.isOk).toBe(true);
    expect(actual).toEqual({ isOk: true, value: { keys: {}, accessToken: "token-value" } });
  });

  it("stops the plain fallback when an encrypted file is left behind", async () => {
    await createSecretVault({ directory, keychain: createMemoryKeychain() }).change((contents) => ({
      ...contents,
      keys: { ZAI_API_KEY: SAMPLE_KEY },
    }));

    const actual = await createSecretVault({ directory, keychain: createBrokenKeychain() }).read();

    expect(actual).toMatchObject({
      isOk: false,
      error: { reason: "the keys are encrypted, but the system keychain is not available" },
    });
  });

  it("writes the vault file for its owner alone", async () => {
    const vault = createSecretVault({ directory, keychain: createMemoryKeychain() });
    const file = path.join(directory, "secrets.enc");

    await vault.change((contents) => ({ ...contents, accessToken: "token-value" }));
    const actualAccess = await describeAccess(file);
    const expectedOwner = os.userInfo().username;

    expect(actualAccess.isOwnerOnly, actualAccess.text).toBe(true);
    expect(actualAccess.text).toContain(expectedOwner);
  });

  // why: in a folder that passes no entries down, Windows gives a new file the process's default entries (SYSTEM, the logon session) as explicit ones, which /inheritance:r keeps
  it.runIf(process.platform === "win32")(
    "writes the vault file for its owner alone in a folder that passes no entries down",
    async () => {
      const owner = `${process.env.USERDOMAIN ?? "."}\\${os.userInfo().username}`;
      await runFile("icacls", [directory, "/inheritance:r", "/grant:r", `${owner}:(F)`]);
      const vault = createSecretVault({ directory, keychain: createMemoryKeychain() });
      const file = path.join(directory, "secrets.enc");

      await vault.change((contents) => ({ ...contents, accessToken: "token-value" }));
      const actualAccess = await describeAccess(file);

      expect(actualAccess.isOwnerOnly, actualAccess.text).toBe(true);
    },
  );
});

describe("key store over the vault", () => {
  it("moves a saved key out of .env and into the vault", async () => {
    const envFile = path.join(directory, ".env");
    await fileSystem.writeFile(envFile, "# keys\nZAI_API_KEY='old'\nMISTRAL_API_KEY='keep'\n");
    const vault = createSecretVault({ directory, keychain: createMemoryKeychain() });
    const store = createKeyStore(directory, {}, vault);

    const saved = await store.set("ZAI_API_KEY", SAMPLE_KEY);
    const actualEnv = await fileSystem.readFile(envFile, "utf8");
    const actualKey = await store.find("ZAI_API_KEY");
    const actualKept = await store.find("MISTRAL_API_KEY");

    expect(saved.isOk).toBe(true);
    expect(actualEnv).toBe("# keys\nMISTRAL_API_KEY='keep'\n");
    expect(actualKey).toEqual({ isOk: true, value: { value: SAMPLE_KEY, source: "vault" } });
    expect(actualKept).toEqual({ isOk: true, value: { value: "keep", source: "env-file" } });
  });

  it("leaves a missing .env missing when a key goes into the vault", async () => {
    const vault = createSecretVault({ directory, keychain: createMemoryKeychain() });
    const store = createKeyStore(directory, {}, vault);

    await store.set("ZAI_API_KEY", SAMPLE_KEY);
    const hasEnvFile = await fileSystem.stat(path.join(directory, ".env")).then(
      () => true,
      () => false,
    );

    expect(hasEnvFile).toBe(false);
  });

  it("lets a process variable win over the vault", async () => {
    const vault = createSecretVault({ directory, keychain: createMemoryKeychain() });
    const store = createKeyStore(directory, { ZAI_API_KEY: "process-key" }, vault);
    await store.set("ZAI_API_KEY", SAMPLE_KEY);

    const actual = await store.find("ZAI_API_KEY");

    expect(actual).toEqual({ isOk: true, value: { value: "process-key", source: "environment" } });
  });

  it("removes a key from the vault and from .env", async () => {
    await fileSystem.writeFile(path.join(directory, ".env"), "ZAI_API_KEY='file-key'\n");
    const vault = createSecretVault({ directory, keychain: createMemoryKeychain() });
    const store = createKeyStore(directory, {}, vault);
    await vault.change((contents) => ({ ...contents, keys: { ZAI_API_KEY: SAMPLE_KEY } }));

    const removed = await store.remove("ZAI_API_KEY");
    const actual = await store.find("ZAI_API_KEY");

    expect(removed.isOk).toBe(true);
    expect(actual).toEqual({ isOk: true, value: undefined });
  });

  it("keeps writing .env, owner-only, when the keychain is not available", async () => {
    const vault = createSecretVault({ directory, keychain: createBrokenKeychain() });
    const store = createKeyStore(directory, {}, vault);
    const envFile = path.join(directory, ".env");

    await store.set("ZAI_API_KEY", SAMPLE_KEY);
    const actualEnv = await fileSystem.readFile(envFile, "utf8");
    const actualAccess = await describeAccess(envFile);

    expect(actualEnv).toBe(`ZAI_API_KEY='${SAMPLE_KEY}'\n`);
    expect(actualAccess.isOwnerOnly, actualAccess.text).toBe(true);
  });
});

async function describeAccess(file: string): Promise<{ isOwnerOnly: boolean; text: string }> {
  if (process.platform !== "win32") {
    const stats = await fileSystem.stat(file);
    const posix = { isOwnerOnly: (stats.mode & 0o077) === 0, text: os.userInfo().username };

    return posix;
  }

  const listed = await runFile("icacls", [file]);
  const grants = listed.stdout
    .split(/\r?\n/)
    .map((line) => line.replace(file, "").trim())
    .filter((line) => line.includes(":("));
  const windows = { isOwnerOnly: grants.length === 1, text: listed.stdout };

  return windows;
}

describe("secret vault across keychain changes", () => {
  it("reads a plain vault written while the keychain was away, then seals it and removes the plain file", async () => {
    await createSecretVault({ directory, keychain: createBrokenKeychain() }).change((contents) => ({
      ...contents,
      accessToken: "token-from-plain",
    }));
    const vault = createSecretVault({ directory, keychain: createMemoryKeychain() });

    const recovered = await vault.read();
    await vault.change((contents) => ({ ...contents, keys: { ZAI_API_KEY: SAMPLE_KEY } }));
    const hasPlain = await fileSystem.stat(path.join(directory, "secrets.json")).then(
      () => true,
      () => false,
    );
    const sealed = await vault.read();

    expect(recovered).toMatchObject({ isOk: true, value: { accessToken: "token-from-plain" } });
    expect(hasPlain).toBe(false);
    expect(sealed).toMatchObject({
      isOk: true,
      value: { accessToken: "token-from-plain", keys: { ZAI_API_KEY: SAMPLE_KEY } },
    });
  });
});
