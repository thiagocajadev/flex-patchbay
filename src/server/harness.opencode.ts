import { existsSync } from "node:fs";
import path from "node:path";
import {
  type HarnessConnector,
  type HarnessPlace,
  type HarnessRequest,
  PROVIDER_ID,
} from "./harness.contract.ts";
import { createDocumentConnector, type WriteBase } from "./harness.document.ts";
import { parseJsoncDocument } from "./harness.jsonc.ts";
import type { OfferedModel } from "./proxy.models.ts";

type OpenCodeModel = { modelID: string; name: string; capabilities: { tools: boolean } };

type OpenCodeProvider = {
  name: string;
  package: string;
  settings: { baseURL: string; apiKey: string };
  models: Record<string, OpenCodeModel>;
};

const PROVIDER_PATH = ["providers", PROVIDER_ID] as const;
const BASE_URL_PATH = [...PROVIDER_PATH, "settings", "baseURL"] as const;
const TOKEN_PATH = [...PROVIDER_PATH, "settings", "apiKey"] as const;
const MODEL_PATH = ["model"] as const;
const MODEL_PREFIX = `${PROVIDER_ID}/`;
const PROVIDER_NAME = "Flex Patchbay";
// why: OpenCode's V2 config names an OpenAI-compatible provider by this package, with the address under settings.baseURL and the key under settings.apiKey (opencode.ai/docs/providers)
const OPENAI_COMPATIBLE_PACKAGE = "@opencode/ai/providers/openai-compatible";
const CONFIG_NAMES = ["opencode.jsonc", "opencode.json"] as const;
const CONTAINERS = {
  keyPaths: [["providers"], PROVIDER_PATH],
  reason: `the file's top level, its providers key or its providers.${PROVIDER_ID} entry is not an object`,
};

// why: OpenCode reads its global config from ~/.config/opencode on every system, as opencode.json or opencode.jsonc, and OPENCODE_CONFIG names another file (opencode.ai/docs/config, opencode.ai/v1/docs/cli)
function createOpenCodeConnector(place: HarnessPlace): HarnessConnector {
  const folder = path.join(place.homeDirectory, ".config", "opencode");
  const defaultFile = findConfigFile(folder);
  const override = place.environment.OPENCODE_CONFIG;
  const connector = createDocumentConnector({
    id: "opencode",
    name: "OpenCode",
    needsModel: false,
    file: override !== undefined && override !== "" ? override : defaultFile,
    defaultFile,
    settingsDirectory: place.settingsDirectory,
    vault: place.vault,
    parse: (text) => parseJsoncDocument(text, CONTAINERS),
    writesFor: listOpenCodeWrites,
    isOutdated: isProviderOutdated,
    previewText: composeOpenCodePreview,
    addressPath: BASE_URL_PATH,
    modelPath: MODEL_PATH,
    tokenPath: TOKEN_PATH,
    addressFor: (address) => `${address}/v1`,
    modelFrom: (stored) =>
      stored.startsWith(MODEL_PREFIX) ? stored.slice(MODEL_PREFIX.length) : undefined,
  });

  return connector;
}

function findConfigFile(folder: string): string {
  const existing = CONFIG_NAMES.map((name) => path.join(folder, name)).find((file) =>
    existsSync(file),
  );
  const file = existing ?? path.join(folder, "opencode.json");

  return file;
}

// why: the provider block is the proxy's own, so it is written whole; a model chosen on the card becomes OpenCode's default as flex-patchbay/<model>
function listOpenCodeWrites(request: HarnessRequest): Array<readonly [readonly string[], unknown]> {
  const writes: Array<readonly [readonly string[], unknown]> = [
    [PROVIDER_PATH, composeProvider(request)],
  ];

  if (request.model !== undefined && request.model.trim() !== "") {
    writes.push([MODEL_PATH, `${MODEL_PREFIX}${request.model.trim()}`]);
  }

  return writes;
}

function composeProvider(target: {
  address: string;
  token: string;
  models: readonly OfferedModel[];
}): OpenCodeProvider {
  const provider: OpenCodeProvider = {
    name: PROVIDER_NAME,
    package: OPENAI_COMPATIBLE_PACKAGE,
    settings: { baseURL: `${target.address}/v1`, apiKey: target.token },
    models: composeModels(target.models),
  };

  return provider;
}

// why: a model OpenCode discovers starts with tools off, and an agent needs them, so each model says it calls tools (opencode.ai/docs/providers)
function composeModels(models: readonly OfferedModel[]): Record<string, OpenCodeModel> {
  const entries = models.map((offered) => [
    offered.id,
    { modelID: offered.id, name: offered.label, capabilities: { tools: true } },
  ]);
  const composed = Object.fromEntries(entries) as Record<string, OpenCodeModel>;

  return composed;
}

// why: models written for other routes or keys are names the proxy no longer routes, so the card asks for Apply again
function isProviderOutdated(
  base: WriteBase,
  target: { address: string; token: string; models: readonly OfferedModel[] },
): boolean {
  const current = base.values.read(PROVIDER_PATH);
  const expected = JSON.stringify(composeProvider(target));
  const isOutdated = !current.isSet || JSON.stringify(current.value) !== expected;

  return isOutdated;
}

function composeOpenCodePreview(request: HarnessRequest): string {
  const writes = Object.fromEntries(
    listOpenCodeWrites(request).map(([keyPath, value]) => [keyPath.join("."), value]),
  );
  const preview = {
    ...(writes.model === undefined ? {} : { model: writes.model }),
    providers: { [PROVIDER_ID]: writes[PROVIDER_PATH.join(".")] },
  };
  const text = JSON.stringify(preview, null, 2);

  return text;
}

export { createOpenCodeConnector };
