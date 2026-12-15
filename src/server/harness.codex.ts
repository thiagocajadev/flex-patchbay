import path from "node:path";
import {
  type HarnessConnector,
  type HarnessFile,
  type HarnessPlace,
  type HarnessRequest,
  type HarnessTarget,
  type HarnessView,
  PROVIDER_ID,
} from "./harness.contract.ts";
import {
  applyShape,
  failFile,
  readFileText,
  readShape,
  removeHarnessFile,
  type ShapedText,
  writeHarnessFile,
} from "./harness.files.ts";
import type { SettingsResult } from "./settings.contract.ts";

type CodexFiles = { config: string; profile: string };

type BlockSplit = { before: string; block: string | undefined; after: string };

type CodexTexts = { config: ShapedText | undefined; profile: ShapedText | undefined };

const BLOCK_START = "# >>> flex-patchbay: written by flex-patchbay, removed by its Disconnect";
const BLOCK_END = "# <<< flex-patchbay";
const PROFILE_HEADER = `# Written by flex-patchbay. Start Codex with: codex --profile ${PROVIDER_ID}`;
const RUN_HINT = `codex --profile ${PROVIDER_ID}`;
const PROVIDER_KEY = `(?:"${PROVIDER_ID}"|'${PROVIDER_ID}'|${PROVIDER_ID})`;
// why: TOML can define the same table as a header, a dotted key or an inline table, and a second definition makes config.toml invalid for every Codex run
const FOREIGN_DEFINITIONS = [
  new RegExp(`^\\s*\\[\\s*model_providers\\s*\\.\\s*${PROVIDER_KEY}\\s*[\\].]`, "m"),
  new RegExp(`^\\s*model_providers\\s*\\.\\s*${PROVIDER_KEY}\\s*[.=]`, "m"),
];
const PROVIDERS_SECTION = /^\s*\[\s*model_providers\s*\]\s*$/;
const TABLE_HEADER = /^\s*\[/;
const SECTION_ENTRY = new RegExp(`^\\s*${PROVIDER_KEY}\\s*[.=]`);
const BLOCK_BASE_URL = /^base_url = "(.*)"$/m;
const PROFILE_MODEL = /^model = "(.*)"$/m;

// why: Codex reads custom providers from ~/.codex/config.toml and a --profile from <name>.config.toml beside it; CODEX_HOME moves the folder (learn.chatgpt.com/docs/config-file)
function createCodexConnector(place: HarnessPlace): HarnessConnector {
  const folder = place.environment.CODEX_HOME || path.join(place.homeDirectory, ".codex");
  const files: CodexFiles = {
    config: path.join(folder, "config.toml"),
    profile: path.join(folder, `${PROVIDER_ID}.config.toml`),
  };
  const connector: HarnessConnector = {
    id: "codex",
    name: "Codex CLI",
    needsModel: true,
    inspect: (target) => inspectCodex(files, target),
    preview: (request) => previewCodex(files, request),
    connect: (request) => connectCodex(files, request),
    disconnect: () => disconnectCodex(files),
  };

  return connector;
}

async function inspectCodex(files: CodexFiles, target: HarnessTarget): Promise<HarnessView> {
  const base: HarnessView = {
    id: "codex",
    name: "Codex CLI",
    files: [files.config, files.profile],
    state: "not-connected",
    model: undefined,
    needsModel: true,
    runHint: RUN_HINT,
    storage: "file",
    detail: undefined,
  };
  const texts = await readCodexTexts(files);

  if (!texts.isOk) {
    const unreadable: HarnessView = { ...base, state: "unreadable", detail: texts.error.reason };

    return unreadable;
  }

  const block = splitBlock(texts.value.config?.text ?? "").block;
  const profileText = texts.value.profile?.text ?? "";
  const blockUrl = block === undefined ? undefined : BLOCK_BASE_URL.exec(block)?.[1];
  const isConnected = blockUrl === `${target.address}/v1` && profileText.startsWith(PROFILE_HEADER);
  const hasToken = block?.includes(composeHeaders(target.token)) ?? false;
  const model = isConnected ? readTomlString(PROFILE_MODEL.exec(profileText)?.[1]) : undefined;
  const isCurrent = !isConnected || isProfileCurrent(profileText);
  const connectedState: HarnessView["state"] = isCurrent ? "connected" : "outdated-setup";
  const view: HarnessView = {
    ...base,
    state: isConnected
      ? hasToken
        ? connectedState
        : "outdated-token"
      : block === undefined
        ? "not-connected"
        : "other-address",
    model,
  };

  return view;
}

// why: a profile written before 0.7.0 lacks web_search = "disabled", and every Codex turn fails until Apply again; the model line and lines the user added do not count
function isProfileCurrent(profileText: string): boolean {
  const lines = new Set(profileText.split("\n"));
  const isCurrent = composeProfile("")
    .split("\n")
    .filter((line) => line !== "" && !PROFILE_MODEL.test(line))
    .every((line) => lines.has(line));

  return isCurrent;
}

function previewCodex(files: CodexFiles, request: HarnessRequest): HarnessFile[] {
  const previews: HarnessFile[] = [
    { file: files.config, text: composeBlock(request) },
    { file: files.profile, text: composeProfile(request.model ?? "") },
  ];

  return previews;
}

async function connectCodex(
  files: CodexFiles,
  request: HarnessRequest,
): Promise<SettingsResult<undefined>> {
  const model = request.model?.trim() ?? "";

  if (model === "") {
    const needsModel = failFile(
      files.profile,
      "a model name is required",
      "choose a model that matches a route",
    );

    return needsModel;
  }

  const texts = await readCodexTexts(files);

  if (!texts.isOk) {
    return texts;
  }

  const config = texts.value.config;
  const split = splitBlock(config?.text ?? "");

  if (definesProviderElsewhere(`${split.before}\n${split.after}`)) {
    const taken = failFile(
      files.config,
      `model_providers.${PROVIDER_ID} is already defined outside the flex-patchbay block`,
      "remove or rename that definition, then connect again",
    );

    return taken;
  }

  const profile = texts.value.profile;

  if (profile !== undefined && !profile.text.startsWith(PROFILE_HEADER)) {
    const foreign = failFile(
      files.profile,
      "this profile was not written by flex-patchbay",
      "rename the file, then connect again",
    );

    return foreign;
  }

  const shape = config?.shape ?? { hasByteOrderMark: false, isCrlf: false };
  const configText = applyShape(insertBlock(split, composeBlock(request)), shape);
  const configWritten = await writeHarnessFile(files.config, configText, split.block === undefined);

  if (!configWritten.isOk) {
    return configWritten;
  }

  const profileWritten = await writeHarnessFile(files.profile, composeProfile(model), false);

  if (!profileWritten.isOk && config !== undefined) {
    await writeHarnessFile(files.config, applyShape(config.text, shape), false);
  }

  return profileWritten;
}

async function disconnectCodex(files: CodexFiles): Promise<SettingsResult<undefined>> {
  const texts = await readCodexTexts(files);

  if (!texts.isOk) {
    return texts;
  }

  const config = texts.value.config;
  const split = splitBlock(config?.text ?? "");

  if (config !== undefined && split.block !== undefined) {
    const remaining = removeBlock(split);
    const removed =
      remaining === ""
        ? await removeHarnessFile(files.config)
        : await writeHarnessFile(files.config, applyShape(remaining, config.shape), false);

    if (!removed.isOk) {
      return removed;
    }
  }

  const profile = texts.value.profile;
  const done: SettingsResult<undefined> = profile?.text.startsWith(PROFILE_HEADER)
    ? await removeHarnessFile(files.profile)
    : { isOk: true, value: undefined };

  return done;
}

async function readCodexTexts(files: CodexFiles): Promise<SettingsResult<CodexTexts>> {
  const config = await readFileText(files.config);

  if (!config.isOk) {
    return config;
  }

  const profile = await readFileText(files.profile);

  if (!profile.isOk) {
    return profile;
  }

  const texts: SettingsResult<CodexTexts> = {
    isOk: true,
    value: {
      config: config.value.isMissing ? undefined : readShape(config.value.text),
      profile: profile.value.isMissing ? undefined : readShape(profile.value.text),
    },
  };

  return texts;
}

function definesProviderElsewhere(text: string): boolean {
  const lines = text.split("\n");
  let isInProvidersSection = false;
  let isInlineDefined = false;

  for (const line of lines) {
    if (TABLE_HEADER.test(line)) {
      isInProvidersSection = PROVIDERS_SECTION.test(line);
      continue;
    }

    if (isInProvidersSection && SECTION_ENTRY.test(line)) {
      isInlineDefined = true;
    }
  }

  const isDefined = isInlineDefined || FOREIGN_DEFINITIONS.some((pattern) => pattern.test(text));

  return isDefined;
}

function splitBlock(text: string): BlockSplit {
  const start = text.indexOf(BLOCK_START);
  const end = start === -1 ? -1 : text.indexOf(BLOCK_END, start);

  if (start === -1 || end === -1) {
    const whole: BlockSplit = { before: text, block: undefined, after: "" };

    return whole;
  }

  const split: BlockSplit = {
    before: text.slice(0, start),
    block: text.slice(start, end + BLOCK_END.length),
    after: text.slice(end + BLOCK_END.length),
  };

  return split;
}

// why: a new block goes at the end, after every table, so its header cannot capture the user's top-level keys; one blank line separates it, and Disconnect removes exactly that line
function insertBlock(split: BlockSplit, block: string): string {
  if (split.block !== undefined) {
    const replaced = `${split.before}${block}${split.after}`;

    return replaced;
  }

  const before = split.before;
  const separator = before === "" ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const appended = `${before}${separator}${block}\n`;

  return appended;
}

function removeBlock(split: BlockSplit): string {
  const before = split.before.endsWith("\n\n") ? split.before.slice(0, -1) : split.before;
  const after = split.after.startsWith("\n") ? split.after.slice(1) : split.after;
  const remaining = `${before}${after}`;

  return remaining;
}

// why: JSON string escapes are valid TOML basic-string escapes, and the API refuses control characters and lone surrogates before they get here
function composeBlock(target: HarnessTarget): string {
  const block = [
    BLOCK_START,
    `[model_providers.${PROVIDER_ID}]`,
    `name = "${PROVIDER_ID}"`,
    `base_url = ${JSON.stringify(`${target.address}/v1`)}`,
    'wire_api = "responses"',
    composeHeaders(target.token),
    BLOCK_END,
  ].join("\n");

  return block;
}

// why: http_headers is a fixed map that needs no environment variable, and without env_key Codex sends no Authorization of its own (codex-rs model-provider-info and model-provider/src/auth.rs)
function composeHeaders(token: string): string {
  const headers = `http_headers = { Authorization = ${JSON.stringify(`Bearer ${token}`)} }`;

  return headers;
}

// why: Codex 0.171 sends a hosted web_search tool by default, which the proxy refuses, so every turn failed (Epic 7 live run)
function composeProfile(model: string): string {
  const profile = [
    PROFILE_HEADER,
    `model = ${JSON.stringify(model)}`,
    `model_provider = "${PROVIDER_ID}"`,
    'web_search = "disabled"',
    "",
  ].join("\n");

  return profile;
}

function readTomlString(escaped: string | undefined): string | undefined {
  if (escaped === undefined) {
    return undefined;
  }

  try {
    const value: unknown = JSON.parse(`"${escaped}"`);
    const text = typeof value === "string" ? value : undefined;

    return text;
  } catch {
    return escaped;
  }
}

export { createCodexConnector };
