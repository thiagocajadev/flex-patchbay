import { existsSync } from "node:fs";
import path from "node:path";
import { isAlias, isMap, isScalar, parseDocument } from "yaml";
import type { HarnessConnector, HarnessPlace, HarnessRequest } from "./harness.contract.ts";
import { createDocumentConnector, type ParseResult } from "./harness.document.ts";
import { createYamlTextDocument } from "./yaml.edit.ts";

const PROVIDER_KEY = "flex-patchbay";
const PROVIDER_NAME = "Flex Patchbay";
const PROVIDER_PATH = ["providers", PROVIDER_KEY] as const;
const BASE_URL_PATH = [...PROVIDER_PATH, "api"] as const;
const TOKEN_PATH = [...PROVIDER_PATH, "api_key"] as const;
const NAME_PATH = [...PROVIDER_PATH, "name"] as const;
const MODEL_PATH = ["model", "default"] as const;
const SELECTED_PROVIDER_PATH = ["model", "provider"] as const;
// why: an alias on a key Connect writes would be recorded as the alias node and written back as a map, so such a file is refused; the 0.9.1 keys are listed because Connect restores them
const OWNED_PATHS: ReadonlyArray<readonly string[]> = [
  BASE_URL_PATH,
  TOKEN_PATH,
  NAME_PATH,
  SELECTED_PROVIDER_PATH,
  MODEL_PATH,
  ["model", "base_url"],
  ["model", "api_key"],
];

// why: HERMES_HOME moves the folder; on Windows the docs name both %LOCALAPPDATA%\hermes and ~/.hermes, so an existing LOCALAPPDATA folder wins
function createHermesConnector(place: HarnessPlace): HarnessConnector {
  const folder = resolveHermesFolder(place);
  const defaultFolder = resolveHermesFolder({
    ...place,
    environment: { ...place.environment, HERMES_HOME: undefined },
  });
  const connector = createDocumentConnector({
    id: "hermes",
    name: "Hermes Agent",
    needsModel: true,
    file: path.join(folder, "config.yaml"),
    defaultFile: path.join(defaultFolder, "config.yaml"),
    settingsDirectory: place.settingsDirectory,
    vault: place.vault,
    parse: parseYamlConfig,
    writesFor: listHermesWrites,
    previewText: composeHermesPreview,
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

// why: a named custom provider is a providers.<key> entry with api, api_key and name, selected by model.provider custom:<key> (hermes-agent docs, integrations/providers, "Named Custom Providers"); 0.9.1 wrote model.base_url and model.api_key instead, which applyManagedValues puts back because this list no longer names them
function listHermesWrites(request: HarnessRequest): Array<readonly [readonly string[], unknown]> {
  const writes: Array<readonly [readonly string[], unknown]> = [
    [BASE_URL_PATH, `${request.address}/v1`],
    [TOKEN_PATH, request.token],
    [NAME_PATH, PROVIDER_NAME],
    [SELECTED_PROVIDER_PATH, `custom:${PROVIDER_KEY}`],
    [MODEL_PATH, request.model?.trim() ?? ""],
  ];

  return writes;
}

function composeHermesPreview(request: HarnessRequest): string {
  const lines = [
    "providers:",
    `  ${PROVIDER_KEY}:`,
    `    api: ${JSON.stringify(`${request.address}/v1`)}`,
    `    api_key: ${JSON.stringify(request.token)}`,
    `    name: ${JSON.stringify(PROVIDER_NAME)}`,
    "model:",
    `  provider: ${JSON.stringify(`custom:${PROVIDER_KEY}`)}`,
    `  default: ${JSON.stringify(request.model?.trim() ?? "")}`,
  ];
  const text = lines.join("\n");

  return text;
}

function parseYamlConfig(text: string | undefined): ParseResult {
  const source = text ?? "";
  const document = parseDocument(source);

  if (document.errors.length > 0) {
    const invalid: ParseResult = {
      isOk: false,
      reason: `the file is not valid YAML (${document.errors[0]?.message.split("\n")[0] ?? "parse error"})`,
    };

    return invalid;
  }

  const contents = document.contents;
  const containers = [["model"], ["providers"], [...PROVIDER_PATH]].map((keyPath) =>
    document.getIn(keyPath, true),
  );

  if ((contents !== null && !isMap(contents)) || containers.some((node) => !isAbsentOrMap(node))) {
    const unexpected: ParseResult = {
      isOk: false,
      reason: `the file's top level, or its model, providers or providers.${PROVIDER_KEY} entry, is not a mapping`,
    };

    return unexpected;
  }

  if (OWNED_PATHS.some((keyPath) => isAlias(document.getIn(keyPath, true)))) {
    const aliased: ParseResult = {
      isOk: false,
      reason: "a value Connect writes under model or providers is a YAML alias",
    };

    return aliased;
  }

  const parsed: ParseResult = { isOk: true, value: createYamlTextDocument(source) };

  return parsed;
}

// why: "model:" with no value parses as a null scalar, which Connect fills like a missing key
function isAbsentOrMap(node: unknown): boolean {
  const isAccepted =
    node === undefined || node === null || isMap(node) || (isScalar(node) && node.value === null);

  return isAccepted;
}

export { createHermesConnector };
