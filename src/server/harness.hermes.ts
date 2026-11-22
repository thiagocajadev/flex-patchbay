import { existsSync } from "node:fs";
import path from "node:path";
import { type Document, isMap, parseDocument } from "yaml";
import type { HarnessConnector, HarnessPlace, HarnessRequest } from "./harness.contract.ts";
import { createDocumentConnector, type ParseResult } from "./harness.document.ts";
import type { PreviousValue, ValueDocument } from "./harness.files.ts";

const BASE_URL_PATH = ["model", "base_url"] as const;
const MODEL_PATH = ["model", "default"] as const;
const TOKEN_PATH = ["model", "api_key"] as const;

// why: HERMES_HOME moves the folder; on Windows the docs name both %LOCALAPPDATA%\hermes and ~/.hermes, so an existing LOCALAPPDATA folder wins
function createHermesConnector(place: HarnessPlace): HarnessConnector {
  const folder = resolveHermesFolder(place);
  const connector = createDocumentConnector({
    id: "hermes",
    name: "Hermes Agent",
    needsModel: true,
    file: path.join(folder, "config.yaml"),
    settingsDirectory: place.settingsDirectory,
    vault: place.vault,
    parse: parseYamlConfig,
    writesFor: listHermesWrites,
    previewText: (request) => {
      const lines = listHermesWrites(request).map(
        ([keyPath, value]) => `  ${keyPath[1]}: ${JSON.stringify(value)}`,
      );
      const text = ["model:", ...lines].join("\n");

      return text;
    },
    addressPath: BASE_URL_PATH,
    modelPath: MODEL_PATH,
    tokenPath: TOKEN_PATH,
    addressFor: (address) => `${address}/v1`,
  });

  return connector;
}

function resolveHermesFolder(place: HarnessPlace): string {
  const override = place.environment.HERMES_HOME;
  const localAppData = place.environment.LOCALAPPDATA;
  const windowsFolder =
    place.platform === "win32" && localAppData !== undefined
      ? path.join(localAppData, "hermes")
      : undefined;
  const folder =
    override !== undefined && override !== ""
      ? override
      : windowsFolder !== undefined && existsSync(windowsFolder)
        ? windowsFolder
        : path.join(place.homeDirectory, ".hermes");

  return folder;
}

// why: a custom endpoint is model.provider custom with base_url, default and api_key (hermes-agent docs, integrations/providers)
function listHermesWrites(request: HarnessRequest): Array<readonly [readonly string[], unknown]> {
  const writes: Array<readonly [readonly string[], unknown]> = [
    [["model", "provider"], "custom"],
    [BASE_URL_PATH, `${request.address}/v1`],
    [MODEL_PATH, request.model?.trim() ?? ""],
    [TOKEN_PATH, request.token],
  ];

  return writes;
}

function parseYamlConfig(text: string | undefined): ParseResult {
  const document = parseDocument(text ?? "");

  if (document.errors.length > 0) {
    const invalid: ParseResult = {
      isOk: false,
      reason: `the file is not valid YAML (${document.errors[0]?.message.split("\n")[0] ?? "parse error"})`,
    };

    return invalid;
  }

  const contents = document.contents;
  const model = document.get("model", true);

  if ((contents !== null && !isMap(contents)) || (model !== undefined && !isMap(model))) {
    const unexpected: ParseResult = {
      isOk: false,
      reason: "the file's top level, or its model entry, is not a mapping",
    };

    return unexpected;
  }

  const parsed: ParseResult = {
    isOk: true,
    value: {
      values: createYamlValues(document),
      serialize: () => document.toString(),
      isBlank: () => ["", "{}"].includes(document.toString().trim()),
    },
  };

  return parsed;
}

// why: the yaml Document API edits nodes in place, so comments and key order in config.yaml survive Connect
function createYamlValues(document: Document): ValueDocument {
  const values: ValueDocument = {
    read: (keyPath) => {
      const found: PreviousValue = document.hasIn(keyPath)
        ? { isSet: true, value: document.getIn(keyPath) }
        : { isSet: false };

      return found;
    },
    write: (keyPath, value) => document.setIn(keyPath, value),
    erase: (keyPath) => {
      document.deleteIn(keyPath);
    },
    isEmptyContainer: (keyPath) => {
      const node = document.getIn(keyPath, true);
      const isEmpty = isMap(node) && node.items.length === 0;

      return isEmpty;
    },
  };

  return values;
}

export { createHermesConnector };
