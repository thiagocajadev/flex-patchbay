import { randomUUID } from "node:crypto";
import fileSystem from "node:fs/promises";
import path from "node:path";
import { ENV_FILE_NAME, type SettingsResult } from "./settings.contract.ts";
import { closesQuote, readEnvKeys } from "./settings.env.ts";

type KeyStore = {
  get: (name: string) => Promise<SettingsResult<string | undefined>>;
  set: (name: string, value: string) => Promise<SettingsResult<undefined>>;
  remove: (name: string) => Promise<SettingsResult<undefined>>;
};

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;
const OPEN_QUOTE = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(["'`])/;
// why: single quotes and backticks keep the value literal, while double quotes expand \n
const QUOTES = ["'", "`", '"'] as const;
// why: Windows Notepad saves .env with a byte order mark, which would hide the first key
const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);

function createKeyStore(
  directory: string,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): KeyStore {
  const file = path.join(directory, ENV_FILE_NAME);
  let pending: Promise<unknown> = Promise.resolve();
  const store: KeyStore = {
    get: async (name) => {
      await pending;
      const found = await readKey(file, name, environment);

      return found;
    },
    set: (name, value) => schedule(() => changeKey(file, name, value)),
    remove: (name) => schedule(() => changeKey(file, name, undefined)),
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

async function readKey(
  file: string,
  name: string,
  environment: Readonly<Record<string, string | undefined>>,
): Promise<SettingsResult<string | undefined>> {
  const invalid = validateName(file, name);

  if (invalid !== undefined) {
    return invalid;
  }

  const fromEnvironment = environment[name];

  if (fromEnvironment !== undefined && fromEnvironment !== "") {
    const found: SettingsResult<string> = { isOk: true, value: fromEnvironment };

    return found;
  }

  const contents = await readEnvFile(file);

  if (!contents.isOk) {
    return contents;
  }

  const parsed = readEnvKeys(file, contents.value);
  const answer: SettingsResult<string | undefined> = parsed.isOk
    ? { isOk: true, value: parsed.value[name] }
    : parsed;

  return answer;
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

  if (value !== undefined && value === "") {
    const rejected: SettingsResult<undefined> = {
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
  const saved = await writeAtomic(file, changed);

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

async function writeAtomic(file: string, contents: string): Promise<SettingsResult<undefined>> {
  const temporary = `${file}.${randomUUID()}.tmp`;

  try {
    await fileSystem.mkdir(path.dirname(file), { recursive: true });
    await fileSystem.writeFile(temporary, contents, { encoding: "utf8", mode: 0o600 });
    await fileSystem.rename(temporary, file);
    const saved: SettingsResult<undefined> = { isOk: true, value: undefined };

    return saved;
  } catch (error) {
    await fileSystem.rm(temporary, { force: true }).catch(() => undefined);
    const code = (error as NodeJS.ErrnoException).code;
    const failed: SettingsResult<undefined> = {
      isOk: false,
      error: {
        file,
        reason: `the file cannot be written (${code ?? "unknown error"})`,
        fix: "check the directory and its permissions",
      },
    };

    return failed;
  }
}

export type { KeyStore };
export { createKeyStore, writeAtomic };
