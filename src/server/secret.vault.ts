import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import fileSystem from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./file.write.ts";
import { isRecord } from "./inbound.contract.ts";
import type { Keychain } from "./secret.keychain.ts";
import type { SettingsResult } from "./settings.contract.ts";

type VaultContents = {
  keys: Record<string, string>;
  accessToken?: string;
  harnesses?: Record<string, unknown>;
  harnessFiles?: Record<string, unknown>;
  bindings?: unknown;
  hasMigratedBindings?: boolean;
};

type VaultStorage = "keychain" | "file";

type SecretVault = {
  storage: VaultStorage;
  read: () => Promise<SettingsResult<VaultContents>>;
  change: (
    update: (contents: VaultContents) => VaultContents,
  ) => Promise<SettingsResult<undefined>>;
};

type VaultPlace = { directory: string; keychain: Keychain | undefined };

type MasterKey = { isAvailable: true; key: Buffer | undefined } | { isAvailable: false };

type SealedFile = { version: 1; iv: string; tag: string; sealed: string };

const ENCRYPTED_FILE = "secrets.enc";
const PLAIN_FILE = "secrets.json";
const CIPHER = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const UNAVAILABLE: MasterKey = { isAvailable: false };
// why: secrets.enc also holds the access token and the harness record, so deleting it means connecting each harness again; its .flex-patchbay.bak keeps the originals
const RESET_FIX =
  "restore secrets.enc from a backup; otherwise delete it, enter the keys again and connect each harness again (each harness file keeps a .flex-patchbay.bak copy of its originals)";
const SEALED_VERSION = 1;
const ACCOUNT_PREFIX = "master-key";
const ACCOUNT_HASH_LENGTH = 16;
// why: the label binds the ciphertext to this format, so a file from another tool never decrypts as ours
const ASSOCIATED_DATA = Buffer.from("flex-patchbay-secrets-v1");

// why: one keychain entry holds a 32-byte key and the secrets live in a file it opens, since Windows caps a credential at 2560 bytes
function createSecretVault(place: VaultPlace): SecretVault {
  const account = deriveAccount(place.directory);
  let master = probeMasterKey(place.keychain, account);
  let pending: Promise<unknown> = Promise.resolve();
  const encryptedFile = path.join(place.directory, ENCRYPTED_FILE);
  const plainFile = path.join(place.directory, PLAIN_FILE);
  const vault: SecretVault = {
    storage: master.isAvailable ? "keychain" : "file",
    read: async () => {
      await pending.catch(() => undefined);
      const contents = await readContents();

      return contents;
    },
    change: (update) => {
      const next = pending.then(
        () => writeChange(update),
        () => writeChange(update),
      );

      pending = next;

      return next;
    },
  };

  function readContents(): Promise<SettingsResult<VaultContents>> {
    const contents = master.isAvailable
      ? readSealed({ file: encryptedFile, plainFile, key: master.key })
      : readPlain(plainFile, encryptedFile);

    return contents;
  }

  async function writeChange(
    update: (contents: VaultContents) => VaultContents,
  ): Promise<SettingsResult<undefined>> {
    const current = await readContents();

    if (!current.isOk) {
      return current;
    }

    const next = update(current.value);

    if (!master.isAvailable || place.keychain === undefined) {
      const savedPlain = await writeAtomic(
        plainFile,
        `${JSON.stringify(next, null, 2)}\n`,
        "private",
      );

      return savedPlain;
    }

    const created = master.key === undefined ? createMasterKey(place.keychain, account) : undefined;

    if (created !== undefined && !created.isOk) {
      return created;
    }

    const key = created?.value ?? master.key;

    if (key === undefined) {
      return failVault(encryptedFile, "the vault has no key", "restart flex-patchbay");
    }

    master = { isAvailable: true, key };
    const savedSealed = await writeAtomic(encryptedFile, sealContents(next, key), "encrypted");

    if (savedSealed.isOk) {
      await fileSystem.rm(plainFile, { force: true }).catch(() => undefined);
    }

    return savedSealed;
  }

  return vault;
}

function deriveAccount(directory: string): string {
  const digest = createHash("sha256").update(path.resolve(directory)).digest("hex");
  const account = `${ACCOUNT_PREFIX}:${digest.slice(0, ACCOUNT_HASH_LENGTH)}`;

  return account;
}

// why: headless Linux may have no Secret Service, so a keychain that throws turns the vault into a private plain file
function probeMasterKey(keychain: Keychain | undefined, account: string): MasterKey {
  if (keychain === undefined) {
    return UNAVAILABLE;
  }

  try {
    const stored = keychain.read(account);
    const probed: MasterKey = {
      isAvailable: true,
      key: stored === undefined ? undefined : Buffer.from(stored, "base64"),
    };

    return probed;
  } catch {
    return UNAVAILABLE;
  }
}

function createMasterKey(keychain: Keychain, account: string): SettingsResult<Buffer> {
  const key = randomBytes(KEY_BYTES);

  try {
    keychain.write(account, key.toString("base64"));
    const created: SettingsResult<Buffer> = { isOk: true, value: key };

    return created;
  } catch {
    const failed = failVault(
      "system keychain",
      "the vault key cannot be stored in the system keychain",
      "unlock the keychain, then try again",
    );

    return failed;
  }
}

// why: a vault written while the keychain was away is a plain secrets.json; it is read once the keychain is back and sealed on the next change, so its token and harness record survive
async function readSealed(place: {
  file: string;
  plainFile: string;
  key: Buffer | undefined;
}): Promise<SettingsResult<VaultContents>> {
  const { file, plainFile, key } = place;
  const text = await readOptionalFile(file);

  if (!text.isOk) {
    return text;
  }

  if (text.value === undefined) {
    const fromPlain = await readPlain(plainFile, file);

    return fromPlain;
  }

  if (key === undefined) {
    const keyless = failVault(
      file,
      "the file is encrypted, but its key is missing from the system keychain",
      RESET_FIX,
    );

    return keyless;
  }

  const opened = openSealed(file, text.value, key);

  return opened;
}

function openSealed(file: string, text: string, key: Buffer): SettingsResult<VaultContents> {
  const damaged = failVault(file, "the file cannot be decrypted", RESET_FIX);

  try {
    const sealed = JSON.parse(text) as SealedFile;
    const decipher = createDecipheriv(CIPHER, key, Buffer.from(sealed.iv, "base64"), {
      authTagLength: TAG_BYTES,
    });

    decipher.setAAD(ASSOCIATED_DATA);
    decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(sealed.sealed, "base64")),
      decipher.final(),
    ]).toString("utf8");
    const contents = parseContents(file, plain);

    return contents;
  } catch {
    return damaged;
  }
}

function sealContents(contents: VaultContents, key: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER, key, iv);

  cipher.setAAD(ASSOCIATED_DATA);
  const sealedBytes = Buffer.concat([
    cipher.update(JSON.stringify(contents), "utf8"),
    cipher.final(),
  ]);
  const sealed: SealedFile = {
    version: SEALED_VERSION,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    sealed: sealedBytes.toString("base64"),
  };
  const sealedText = `${JSON.stringify(sealed)}\n`;

  return sealedText;
}

// why: an encrypted vault left behind while the keychain is away must stop the read; an empty plain vault would hide every key
async function readPlain(
  file: string,
  encryptedFile: string,
): Promise<SettingsResult<VaultContents>> {
  const hasEncrypted = await fileSystem.stat(encryptedFile).then(
    () => true,
    () => false,
  );

  if (hasEncrypted) {
    const locked = failVault(
      encryptedFile,
      "the keys are encrypted, but the system keychain is not available",
      "unlock the system keychain, then restart flex-patchbay",
    );

    return locked;
  }

  const text = await readOptionalFile(file);

  if (!text.isOk || text.value === undefined) {
    const answer: SettingsResult<VaultContents> = text.isOk
      ? { isOk: true, value: emptyContents() }
      : text;

    return answer;
  }

  const contents = parseContents(file, text.value);

  return contents;
}

function parseContents(file: string, text: string): SettingsResult<VaultContents> {
  const damaged = failVault(
    file,
    "the file is damaged",
    `delete ${path.basename(file)} and enter the keys again`,
  );

  try {
    const parsed: unknown = JSON.parse(text);
    const isValid = isRecord(parsed) && isRecord(parsed.keys);
    const contents: SettingsResult<VaultContents> = isValid
      ? { isOk: true, value: parsed as VaultContents }
      : damaged;

    return contents;
  } catch {
    return damaged;
  }
}

async function readOptionalFile(file: string): Promise<SettingsResult<string | undefined>> {
  try {
    const text = await fileSystem.readFile(file, "utf8");
    const found: SettingsResult<string | undefined> = { isOk: true, value: text };

    return found;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const answer: SettingsResult<string | undefined> =
      code === "ENOENT"
        ? { isOk: true, value: undefined }
        : failVault(
            file,
            `the file cannot be read (${code ?? "unknown error"})`,
            "check its permissions",
          );

    return answer;
  }
}

function emptyContents(): VaultContents {
  const empty: VaultContents = { keys: {} };

  return empty;
}

function failVault(file: string, reason: string, fix: string): SettingsResult<never> {
  const failed: SettingsResult<never> = { isOk: false, error: { file, reason, fix } };

  return failed;
}

export type { SecretVault, VaultContents, VaultStorage };
export { createSecretVault, ENCRYPTED_FILE, PLAIN_FILE };
