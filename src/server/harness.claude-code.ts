import path from "node:path";
import {
  composeOfferedRows,
  composePickerList,
  isPickerOutdated,
} from "./harness.claude-picker.ts";
import type { HarnessConnector, HarnessPlace, HarnessRequest } from "./harness.contract.ts";
import { createDocumentConnector, type ParseResult } from "./harness.document.ts";
import type { PreviousValue, ValueDocument } from "./harness.files.ts";
import { isRecord } from "./inbound.contract.ts";

type JsonObject = Record<string, unknown>;

const BASE_URL_PATH = ["env", "ANTHROPIC_BASE_URL"] as const;
const TOKEN_PATH = ["env", "ANTHROPIC_AUTH_TOKEN"] as const;
const MODEL_PATH = ["env", "ANTHROPIC_MODEL"] as const;
const DEFAULT_INDENT = "  ";
const JSON_INDENT = /^([ \t]+)\S/m;

// why: Claude Code reads its gateway from the env block of settings.json and its /model rows from modelPicker; CLAUDE_CONFIG_DIR moves that folder (code.claude.com/docs/en/settings)
function createClaudeCodeConnector(place: HarnessPlace): HarnessConnector {
  const folder = place.environment.CLAUDE_CONFIG_DIR || path.join(place.homeDirectory, ".claude");
  const connector = createDocumentConnector({
    id: "claude-code",
    name: "Claude Code",
    needsModel: false,
    file: path.join(folder, "settings.json"),
    defaultFile: path.join(place.homeDirectory, ".claude", "settings.json"),
    settingsDirectory: place.settingsDirectory,
    vault: place.vault,
    parse: parseJsonSettings,
    writesFor: listEnvWrites,
    listsFor: (request) => [composePickerList(request.models)],
    isOutdated: (base, target) => isPickerOutdated(base, target.models),
    previewText: composeClaudePreview,
    addressPath: BASE_URL_PATH,
    modelPath: MODEL_PATH,
    tokenPath: TOKEN_PATH,
    addressFor: (address) => address,
  });

  return connector;
}

// why: the preview is composed without reading the file, so it shows the rows Connect adds; a row of the user's for the same model stays in their place
function composeClaudePreview(request: HarnessRequest): string {
  const env = Object.fromEntries(
    listEnvWrites(request).map(([keyPath, value]) => [keyPath[1], value]),
  );
  const rows = composeOfferedRows([], request.models);
  const preview = rows.length === 0 ? { env } : { env, modelPicker: { options: rows } };
  const text = JSON.stringify(preview, null, 2);

  return text;
}

// why: ANTHROPIC_BASE_URL takes the host only, since Claude Code appends /v1/messages itself (docs/wire-contracts.md)
function listEnvWrites(request: HarnessRequest): Array<readonly [readonly string[], unknown]> {
  const writes: Array<readonly [readonly string[], unknown]> = [
    [BASE_URL_PATH, request.address],
    [TOKEN_PATH, request.token],
  ];

  if (request.model !== undefined && request.model.trim() !== "") {
    writes.push([MODEL_PATH, request.model.trim()]);
  }

  return writes;
}

function parseJsonSettings(text: string | undefined): ParseResult {
  if (text === undefined || text.trim() === "") {
    const empty = createJsonDocument({}, DEFAULT_INDENT);

    return empty;
  }

  try {
    const parsed: unknown = JSON.parse(text);

    if (!isRecord(parsed)) {
      const notObject: ParseResult = { isOk: false, reason: "the file is not a JSON object" };

      return notObject;
    }

    const document = createJsonDocument(parsed, JSON_INDENT.exec(text)?.[1] ?? DEFAULT_INDENT);

    return document;
  } catch {
    const invalid: ParseResult = { isOk: false, reason: "the file is not valid JSON" };

    return invalid;
  }
}

// why: the file keeps the indentation its owner chose, so Connect changes only the keys it manages
function createJsonDocument(root: JsonObject, indent: string): ParseResult {
  const values: ValueDocument = {
    read: (keyPath) => readJson(root, keyPath),
    write: (keyPath, value) => writeJson(root, keyPath, value),
    erase: (keyPath) => eraseJson(root, keyPath),
    isEmptyContainer: (keyPath) => {
      const found = readJson(root, keyPath);
      const isEmpty = found.isSet && isRecord(found.value) && Object.keys(found.value).length === 0;

      return isEmpty;
    },
  };
  const document: ParseResult = {
    isOk: true,
    value: {
      values,
      serialize: () => `${JSON.stringify(root, null, indent)}\n`,
      isBlank: () => Object.keys(root).length === 0,
    },
  };

  return document;
}

function readJson(root: JsonObject, keyPath: readonly string[]): PreviousValue {
  let current: unknown = root;

  for (const key of keyPath) {
    if (!isRecord(current) || !(key in current)) {
      const absent: PreviousValue = { isSet: false };

      return absent;
    }

    current = current[key];
  }

  const found: PreviousValue = { isSet: true, value: current };

  return found;
}

function writeJson(root: JsonObject, keyPath: readonly string[], value: unknown): void {
  let current = root;

  for (const key of keyPath.slice(0, -1)) {
    const child = current[key];

    if (!isRecord(child)) {
      current[key] = {};
    }

    current = current[key] as JsonObject;
  }

  current[keyPath.at(-1) ?? ""] = value;
}

function eraseJson(root: JsonObject, keyPath: readonly string[]): void {
  const parentPath = keyPath.slice(0, -1);
  const parent =
    parentPath.length === 0 ? { isSet: true, value: root } : readJson(root, parentPath);

  if (parent.isSet && isRecord(parent.value)) {
    delete parent.value[keyPath.at(-1) ?? ""];
  }
}

export { createClaudeCodeConnector };
