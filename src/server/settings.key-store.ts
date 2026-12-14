import fileSystem from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./file.write.ts";
import { addBindings, type BindingEntry, type KeyBindings, readBindings } from "./key.binding.ts";
import type { SecretVault, VaultContents } from "./secret.vault.ts";
import { ENV_FILE_NAME, type SettingsResult } from "./settings.contract.ts";
import { closesQuote, readEnvKeys } from "./settings.env.ts";

type KeySource = "environment" | "vault" | "env-file";

type FoundKey = { value: string; source: KeySource } | undefined;

type StoredBindings = { bindings: KeyBindings; isMigrated: boolean };

type KeyStore = {
  find: (name: string) => Promise<SettingsResult<FoundKey>>;
  set: (name: string, value: string) => Promise<SettingsResult<undefined>>;
  remove: (name: string) => Promise<SettingsResult<undefined>>;
  readBindings: () => Promise<SettingsResult<StoredBindings>>;
  bind: (
    entries: readonly BindingEntry[],
    shouldMarkMigrated?: boolean,
  ) => Promise<SettingsResult<undefined>>;
};

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;
const OPEN_QUOTE = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(["'`])/;
// why: single quotes and backticks keep the value literal, while double quotes expand \n
const QUOTES = ["'", "`", '"'] as const;
// why: Windows Notepad saves .env with a byte order mark, which would hide the first key
const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);

// why: a variable set in the process wins for CI and headless use, then the encrypted vault, then the hand-edited .env
function createKeyStore(
  directory: string,
  environment: Readonly<Record<string, string | undefined>> = process.env,
  vault?: SecretVault,
): KeyStore {
  const file = path.join(directory, ENV_FILE_NAME);
  const sealedVault = vault?.storage === "keychain" ? vault : undefined;
  // why: bindings carry no key, so they live in the vault whatever its storage; a store built without a vault (tests) keeps them for its own life only
  const bindingPlace = vault ?? createMemoryVault();
  let pending: Promise<unknown> = Promise.resolve();
  const store: KeyStore = {
    find: async (name) => {
      await pending.catch(() => undefined);
      const found = await findKey({ file, name, environment, vault: sealedVault });

      return found;
    },
    set: (name, value) =>
      schedule(() =>
        sealedVault === undefined
          ? changeKey(file, name, value)
          : moveKeyIntoVault({ file, name, value, vault: sealedVault }),
      ),
    remove: (name) => schedule(() => removeKeyEverywhere(file, name, sealedVault)),
    readBindings: async () => {
      await pending.catch(() => undefined);
      const stored = await readStoredBindings(bindingPlace);

      return stored;
    },
    bind: (entries, shouldMarkMigrated = false) =>
      schedule(() => storeBindings(bindingPlace, entries, shouldMarkMigrated)),
  };

  function schedule(
    operation: () => Promise<SettingsResult<undefined>>,
  ): Promise<SettingsResult<undefined>> {
    const next = pending.then(operation, operation);

    pending = next;

    return next;
  }

  return store;
}

async function readStoredBindings(vault: SecretVault): Promise<SettingsResult<StoredBindings>> {
  const read = await vault.read();

  if (!read.isOk) {
    return read;
  }

  const stored: SettingsResult<StoredBindings> = {
    isOk: true,
    value: {
      bindings: readBindings(read.value.bindings),
      isMigrated: read.value.hasMigratedBindings === true,
    },
  };

  return stored;
}

async function storeBindings(
  vault: SecretVault,
  entries: readonly BindingEntry[],
  shouldMarkMigrated: boolean,
): Promise<SettingsResult<undefined>> {
  const stored = await vault.change((contents) => ({
    ...contents,
    bindings: addBindings(readBindings(contents.bindings), entries),
    ...(shouldMarkMigrated ? { hasMigratedBindings: true } : {}),
  }));

  return stored;
}

function createMemoryVault(): SecretVault {
  let contents: VaultContents = { keys: {} };
  const vault: SecretVault = {
    storage: "file",
    read: async () => ({ isOk: true, value: contents }),
    change: async (update) => {
      contents = update(contents);

      return { isOk: true, value: undefined };
    },
  };

  return vault;
}

async function findKey(lookup: {
  file: string;
  name: string;
  environment: Readonly<Record<string, string | undefined>>;
  vault: SecretVault | undefined;
}): Promise<SettingsResult<FoundKey>> {
  const { file, name, environment, vault } = lookup;
  const invalid = validateName(file, name);

  if (invalid !== undefined) {
    return invalid;
  }

  const fromEnvironment = environment[name];

  if (fromEnvironment !== undefined && fromEnvironment !== "") {
    const found: SettingsResult<FoundKey> = {
      isOk: true,
      value: { value: fromEnvironment, source: "environment" },
    };

    return found;
  }

  const sealed = vault === undefined ? undefined : await vault.read();

  if (sealed !== undefined && !sealed.isOk) {
    return sealed;
  }

  const fromVault = sealed?.value.keys[name];

  if (fromVault !== undefined) {
    const found: SettingsResult<FoundKey> = {
      isOk: true,
      value: { value: fromVault, source: "vault" },
    };

    return found;
  }

  const fromFile = await readEnvKey(file, name);

  return fromFile;
}

async function readEnvKey(file: string, name: string): Promise<SettingsResult<FoundKey>> {
  const contents = await readEnvFile(file);

  if (!contents.isOk) {
    return contents;
  }

  const parsed = readEnvKeys(file, contents.value);

  if (!parsed.isOk) {
    return parsed;
  }

  const value = parsed.value[name];
  const found: FoundKey = value === undefined ? undefined : { value, source: "env-file" };
  const answer: SettingsResult<FoundKey> = { isOk: true, value: found };

  return answer;
}

// why: a key the page saves leaves .env in the same step, so its plaintext copy does not outlive the encrypted one
async function moveKeyIntoVault(move: {
  file: string;
  name: string;
  value: string;
  vault: SecretVault;
}): Promise<SettingsResult<undefined>> {
  const { file, name, value, vault } = move;
  const invalid = validateName(file, name) ?? validateValue(file, name, value);

  if (invalid !== undefined) {
    return invalid;
  }

  const sealed = await vault.change((contents) => ({
    ...contents,
    keys: { ...contents.keys, [name]: value },
  }));

  if (!sealed.isOk) {
    return sealed;
  }

  const removed = await removeFromEnvFile(file, name);

  return removed;
}

async function removeKeyEverywhere(
  file: string,
  name: string,
  vault: SecretVault | undefined,
): Promise<SettingsResult<undefined>> {
  const invalid = validateName(file, name);

  if (invalid !== undefined) {
    return invalid;
  }

  const sealed =
    vault === undefined
      ? undefined
      : await vault.change((contents) => ({
          ...contents,
          keys: Object.fromEntries(
            Object.entries(contents.keys).filter(([keyName]) => keyName !== name),
          ),
        }));

  if (sealed !== undefined && !sealed.isOk) {
    return sealed;
  }

  const removed = await removeFromEnvFile(file, name);

  return removed;
}

async function removeFromEnvFile(file: string, name: string): Promise<SettingsResult<undefined>> {
  const found = await readEnvKey(file, name);

  if (found.isOk && found.value === undefined) {
    const untouched: SettingsResult<undefined> = { isOk: true, value: undefined };

    return untouched;
  }

  const removed = await changeKey(file, name, undefined);

  return removed;
}

async function changeKey(
  file: string,
  name: string,
  value: string | undefined,
): Promise<SettingsResult<undefined>> {
  const invalid = validateName(file, name);

  if (invalid !== undefined) {
    return invalid;
  }

  const empty = value === undefined ? undefined : validateValue(file, name, value);

  if (empty !== undefined) {
    return empty;
  }

  const serialized = value === undefined ? undefined : serializeKey(file, name, value);

  if (serialized !== undefined && !serialized.isOk) {
    return serialized;
  }

  const contents = await readEnvFile(file);

  if (!contents.isOk) {
    return contents;
  }

  const parsed = readEnvKeys(file, contents.value);

  if (!parsed.isOk) {
    return parsed;
  }

  const changed = replaceAssignment(
    contents.value,
    name,
    serialized?.isOk ? serialized.value : undefined,
  );
  const saved = await writeAtomic(file, changed, "private");

  return saved;
}

function validateName(file: string, name: string): SettingsResult<never> | undefined {
  if (VARIABLE_NAME.test(name)) {
    return undefined;
  }

  const rejected: SettingsResult<never> = {
    isOk: false,
    error: {
      file,
      key: name,
      reason: "the variable name is invalid",
      fix: "use letters, digits and _, starting with a letter or _",
    },
  };

  return rejected;
}

function validateValue(
  file: string,
  name: string,
  value: string,
): SettingsResult<never> | undefined {
  if (value !== "") {
    return undefined;
  }

  const rejected: SettingsResult<never> = {
    isOk: false,
    error: {
      file,
      key: name,
      reason: "a key cannot be empty",
      fix: "enter a non-empty key or remove it",
    },
  };

  return rejected;
}

function serializeKey(file: string, name: string, value: string): SettingsResult<string> {
  const quote = QUOTES.find((candidate) => !value.includes(candidate));

  if (quote === undefined) {
    const rejected: SettingsResult<string> = {
      isOk: false,
      error: {
        file,
        key: name,
        reason: "the value contains all supported quote delimiters",
        fix: "use a key without one of the quote delimiters",
      },
    };

    return rejected;
  }

  const serialized: SettingsResult<string> = {
    isOk: true,
    value: `${name}=${quote}${value}${quote}`,
  };

  return serialized;
}

// why: the rewritten key keeps its line, and a multi-line value ends where settings.env.ts ends it
function replaceAssignment(text: string, name: string, assignment: string | undefined): string {
  const lines = text === "" ? [] : text.split(/\r?\n/);
  const preserved: string[] = [];
  let isWritten = assignment === undefined;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const matchedName = ASSIGNMENT.exec(line)?.[1];

    if (matchedName !== name) {
      preserved.push(line);
      continue;
    }

    const opening = OPEN_QUOTE.exec(line);
    const quote = opening?.[1];
    const rest = opening === null ? "" : line.slice(opening[0].length);

    if (quote !== undefined && !closesQuote(rest, quote)) {
      while (index + 1 < lines.length && !closesQuote(lines[index + 1] ?? "", quote)) {
        index += 1;
      }

      index += 1;
    }

    if (!isWritten && assignment !== undefined) {
      preserved.push(assignment);
      isWritten = true;
    }
  }

  if (!isWritten && assignment !== undefined) {
    preserved.push(assignment);
  }

  const cleaned = preserved.filter((line, index) => index < preserved.length - 1 || line !== "");
  const joined = cleaned.length === 0 ? "" : `${cleaned.join("\n")}\n`;

  return joined;
}

async function readEnvFile(file: string): Promise<SettingsResult<string>> {
  try {
    const rawText = await fileSystem.readFile(file, "utf8");
    const text = rawText.startsWith(BYTE_ORDER_MARK) ? rawText.slice(1) : rawText;
    const read: SettingsResult<string> = { isOk: true, value: text };

    return read;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;

    if (code === "ENOENT") {
      const empty: SettingsResult<string> = { isOk: true, value: "" };

      return empty;
    }

    const failed: SettingsResult<string> = {
      isOk: false,
      error: {
        file,
        reason: `the file cannot be read (${code ?? "unknown error"})`,
        fix: "check its permissions",
      },
    };

    return failed;
  }
}

export type { FoundKey, KeySource, KeyStore, StoredBindings };
export { createKeyStore };
