import fileSystem from "node:fs/promises";
import path from "node:path";
import {
  ENV_FILE_NAME,
  type LoadedSettings,
  SETTINGS_FILE_NAME,
  SETTINGS_VERSION,
  type SettingsError,
  type SettingsFile,
  type SettingsResult,
} from "./settings.contract.ts";
import { readEnvKeys } from "./settings.env.ts";
import { currentSettingsHost, resolveSettingsDir, type SettingsHost } from "./settings.resolve.ts";
import { validateSections } from "./settings.validate.ts";

type FileRead = { isMissing: true } | { isMissing: false; text: string };

const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);
const JSON_LINE_COLUMN = /\(line (\d+) column \d+\)/;
const JSON_POSITION = /in JSON at position (\d+)/;
const JSON_END_OF_INPUT = /^Unexpected end of JSON input/;
const JSON_UNEXPECTED_TOKEN = /^Unexpected token '(.+?)', /;
const DEFAULT_SETTINGS: SettingsFile = { version: SETTINGS_VERSION, providers: [], routes: [] };

async function loadUserSettings(
  host: SettingsHost = currentSettingsHost(),
): Promise<SettingsResult<LoadedSettings>> {
  const directoryResult = resolveSettingsDir(host);

  if (!directoryResult.isOk) {
    return directoryResult;
  }

  const loaded = await loadSettings(directoryResult.value);

  return loaded;
}

async function loadSettings(directory: string): Promise<SettingsResult<LoadedSettings>> {
  const keysResult = await loadEnvKeys(path.join(directory, ENV_FILE_NAME));

  if (!keysResult.isOk) {
    return keysResult;
  }

  const settingsResult = await loadSettingsFile(path.join(directory, SETTINGS_FILE_NAME));

  if (!settingsResult.isOk) {
    return settingsResult;
  }

  const loaded: SettingsResult<LoadedSettings> = {
    isOk: true,
    value: { directory, keys: keysResult.value, settings: settingsResult.value },
  };

  return loaded;
}

async function loadEnvKeys(file: string): Promise<SettingsResult<Record<string, string>>> {
  const fileRead = await readOptionalFile(file);

  if (!fileRead.isOk) {
    return fileRead;
  }

  if (fileRead.value.isMissing) {
    const emptyKeys: SettingsResult<Record<string, string>> = { isOk: true, value: {} };

    return emptyKeys;
  }

  const keysResult = readEnvKeys(file, fileRead.value.text);

  return keysResult;
}

async function loadSettingsFile(file: string): Promise<SettingsResult<SettingsFile>> {
  const fileRead = await readOptionalFile(file);

  if (!fileRead.isOk) {
    return fileRead;
  }

  if (fileRead.value.isMissing) {
    const defaultResult: SettingsResult<SettingsFile> = { isOk: true, value: DEFAULT_SETTINGS };

    return defaultResult;
  }

  const parsedResult = parseSettingsJson(file, fileRead.value.text);

  if (!parsedResult.isOk) {
    return parsedResult;
  }

  const validatedResult = validateSettings(file, parsedResult.value);

  return validatedResult;
}

function parseSettingsJson(file: string, text: string): SettingsResult<unknown> {
  try {
    const parsed: SettingsResult<unknown> = { isOk: true, value: JSON.parse(text) };

    return parsed;
  } catch (parseError) {
    const reason = parseError instanceof Error ? parseError.message : String(parseError);
    const invalidJson: SettingsResult<unknown> = {
      isOk: false,
      error: {
        file,
        line: findJsonErrorLine(text, reason),
        reason: `the file is not valid JSON (${reason})`,
        fix: "correct the JSON at that line, or delete the file to start from the defaults",
      },
    };

    return invalidJson;
  }
}

function findJsonErrorLine(text: string, reason: string): number | undefined {
  const reportedLine = JSON_LINE_COLUMN.exec(reason)?.[1];

  if (reportedLine !== undefined) {
    return Number(reportedLine);
  }

  const position = locateJsonError(text, reason);
  const lineNumber =
    position === undefined ? undefined : text.slice(0, position).split("\n").length;

  return lineNumber;
}

function locateJsonError(text: string, reason: string): number | undefined {
  const reportedPosition = JSON_POSITION.exec(reason)?.[1];

  if (reportedPosition !== undefined) {
    return Number(reportedPosition);
  }

  if (JSON_END_OF_INPUT.test(reason)) {
    return text.trimEnd().length;
  }

  const token = JSON_UNEXPECTED_TOKEN.exec(reason)?.[1];
  const tokenPosition = token === undefined ? undefined : findOutsideStrings(text, token);

  return tokenPosition;
}

function findOutsideStrings(text: string, token: string): number | undefined {
  let isInString = false;
  let isEscaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (isInString) {
      isInString = isEscaped || character !== '"';
      isEscaped = !isEscaped && character === "\\";
      continue;
    }

    if (text.startsWith(token, index)) {
      return index;
    }

    isInString = character === '"';
  }

  return undefined;
}

function validateSettings(file: string, parsed: unknown): SettingsResult<SettingsFile> {
  const isObject = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
  const version = isObject ? (parsed as Record<string, unknown>).version : undefined;

  if (version === SETTINGS_VERSION) {
    const sectionsResult = validateSections(file, parsed as Record<string, unknown>);
    const validResult: SettingsResult<SettingsFile> = sectionsResult.isOk
      ? { isOk: true, value: { version: SETTINGS_VERSION, ...sectionsResult.value } }
      : sectionsResult;

    return validResult;
  }

  const versionError: SettingsResult<SettingsFile> = {
    isOk: false,
    error: describeVersionError(file, isObject, version),
  };

  return versionError;
}

function describeVersionError(file: string, isObject: boolean, version: unknown): SettingsError {
  if (!isObject) {
    const notObject = {
      file,
      reason: "the file holds a JSON value that is not an object",
      fix: `write an object such as { "version": ${SETTINGS_VERSION} }`,
    };

    return notObject;
  }

  const unsupportedVersion = {
    file,
    key: "version",
    reason: `found ${JSON.stringify(version) ?? "no value"}, and this release reads version ${SETTINGS_VERSION}`,
    fix: `set "version" to ${SETTINGS_VERSION}`,
  };

  return unsupportedVersion;
}

async function readOptionalFile(file: string): Promise<SettingsResult<FileRead>> {
  try {
    const rawText = await fileSystem.readFile(file, "utf8");
    const text = rawText.startsWith(BYTE_ORDER_MARK) ? rawText.slice(1) : rawText;
    const present: SettingsResult<FileRead> = { isOk: true, value: { isMissing: false, text } };

    return present;
  } catch (readError) {
    const code = (readError as NodeJS.ErrnoException).code;

    if (code === "ENOENT") {
      const missing: SettingsResult<FileRead> = { isOk: true, value: { isMissing: true } };

      return missing;
    }

    const unreadable: SettingsResult<FileRead> = {
      isOk: false,
      error: {
        file,
        reason: `the file cannot be read (${code ?? "unknown error"})`,
        fix: "make sure it is a regular file that your user can read",
      },
    };

    return unreadable;
  }
}

export { loadSettings, loadSettingsFile, loadUserSettings };
