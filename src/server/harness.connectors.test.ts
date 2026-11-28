import { createHash } from "node:crypto";
import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarnessApi, createHarnessConnectors } from "./harness.api.ts";
import type { HarnessConnector, HarnessId } from "./harness.contract.ts";
import { createHarnessRefresher, watchSettingsChanges } from "./harness.refresh.ts";
import type { OfferedModel } from "./proxy.models.ts";
import { createMemoryKeychain } from "./secret.fixtures.ts";
import { createSecretVault, type SecretVault } from "./secret.vault.ts";
import type { SettingsResult } from "./settings.contract.ts";
import type { SettingsService } from "./settings.service.ts";

const ADDRESS = "http://127.0.0.1:4180";
const TOKEN = "test-access-token";
const NO_MODELS: readonly OfferedModel[] = [];
const ROUTE_MODEL: OfferedModel = {
  id: "nemotron",
  label: "nemotron",
  description: "Route: nvidia-nim",
  kind: "route",
};
const FREE_MODEL: OfferedModel = {
  id: "zai/glm-4.5-flash",
  label: "glm-4.5-flash · Z.ai · free",
  description: "Free on Z.ai",
  kind: "free",
};

function pickerRow(offered: OfferedModel): Record<string, string> {
  const row = {
    model: offered.id,
    label: offered.label,
    description: offered.description,
    behavesAs: "claude-sonnet-4-6",
  };

  return row;
}

let root: string;
let home: string;
let settingsDirectory: string;
let vault: SecretVault;

beforeEach(async () => {
  root = await fileSystem.mkdtemp(path.join(os.tmpdir(), "flex-patchbay-harness-"));
  home = path.join(root, "home");
  settingsDirectory = path.join(root, "settings");
  vault = createSecretVault({ directory: settingsDirectory, keychain: createMemoryKeychain() });
  await fileSystem.mkdir(home, { recursive: true });
});

afterEach(async () => {
  const target = await fileSystem.realpath(root);
  const allowed = await fileSystem.realpath(os.tmpdir());

  if (!target.startsWith(`${allowed}${path.sep}`)) {
    throw new Error("test cleanup escaped the temporary directory");
  }

  await fileSystem.rm(target, { recursive: true, force: true });
});

function connectorFor(id: HarnessId, environment: Record<string, string> = {}): HarnessConnector {
  const connector = createHarnessConnectors({
    homeDirectory: home,
    settingsDirectory,
    vault,
    platform: "linux",
    environment,
  }).find((candidate) => candidate.id === id);

  if (connector === undefined) {
    throw new Error(`no connector ${id}`);
  }

  return connector;
}

async function writeHomeFile(relative: string, text: string): Promise<string> {
  const file = path.join(home, relative);

  await fileSystem.mkdir(path.dirname(file), { recursive: true });
  await fileSystem.writeFile(file, text);

  return file;
}

// why: a record saved before 0.12.0 sits under the vault's harnesses key and names no file
async function saveLegacyRecord(id: HarnessId, record: unknown): Promise<void> {
  await vault.change((contents) => {
    const changed = { ...contents, harnesses: { ...contents.harnesses, [id]: record } };

    return changed;
  });
}

async function sha256Of(file: string): Promise<string> {
  const digest = createHash("sha256")
    .update(await fileSystem.readFile(file))
    .digest("hex");

  return digest;
}

async function readJson(file: string): Promise<unknown> {
  const parsed: unknown = JSON.parse(await fileSystem.readFile(file, "utf8"));

  return parsed;
}

describe("Claude Code connector", () => {
  it("writes the env block, keeps other settings, backs up the file and reports connected", async () => {
    const file = await writeHomeFile(
      ".claude/settings.json",
      JSON.stringify({ theme: "dark", env: { ANTHROPIC_BASE_URL: "https://gateway.example" } }),
    );
    const connector = connectorFor("claude-code");

    const connected = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    const actualSettings = await readJson(file);
    const actualBackup = await readJson(`${file}.flex-patchbay.bak`);
    const actualView = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
    });

    const expectedSettings = {
      theme: "dark",
      env: { ANTHROPIC_BASE_URL: ADDRESS, ANTHROPIC_AUTH_TOKEN: TOKEN },
    };
    const expectedBackup = {
      theme: "dark",
      env: { ANTHROPIC_BASE_URL: "https://gateway.example" },
    };

    expect(connected.isOk).toBe(true);
    expect(actualSettings).toEqual(expectedSettings);
    expect(actualBackup).toEqual(expectedBackup);
    expect(actualView.state).toBe("connected");
  });

  it("restores the values from before the first Connect, even after a second Connect", async () => {
    const file = await writeHomeFile(
      ".claude/settings.json",
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://gateway.example", OTHER: "1" } }),
    );
    const connector = connectorFor("claude-code");

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    await connector.disconnect(ADDRESS);
    const actualSettings = await readJson(file);
    const actualView = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
    });

    const expectedSettings = { env: { ANTHROPIC_BASE_URL: "https://gateway.example", OTHER: "1" } };

    expect(actualSettings).toEqual(expectedSettings);
    expect(actualView.state).toBe("not-connected");
  });

  it("removes a settings file it created when the file did not exist", async () => {
    const connector = connectorFor("claude-code", { CLAUDE_CONFIG_DIR: path.join(home, "custom") });
    const file = path.join(home, "custom", "settings.json");

    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    await connector.disconnect(ADDRESS);
    const actualExists = await fileSystem.access(file).then(
      () => true,
      () => false,
    );

    expect(actualExists).toBe(false);
  });

  it("removes an env block it created, but keeps one that was already there, even if empty", async () => {
    const created = await writeHomeFile(".claude/settings.json", '{\n  "theme": "dark"\n}\n');
    const connector = connectorFor("claude-code");

    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    await connector.disconnect(ADDRESS);
    const actualCreated = await readJson(created);
    await fileSystem.writeFile(created, '{\n  "env": {}\n}\n');
    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    await connector.disconnect(ADDRESS);
    const actualKept = await readJson(created);

    const expectedCreated = { theme: "dark" };
    const expectedKept = { env: {} };

    expect(actualCreated).toEqual(expectedCreated);
    expect(actualKept).toEqual(expectedKept);
  });

  it("keeps the original in the backup after a second Connect and a Disconnect", async () => {
    const original =
      '{\n    "env": {\n        "ANTHROPIC_BASE_URL": "https://corp.example"\n    }\n}\n';
    const file = await writeHomeFile(".claude/settings.json", original);
    const connector = connectorFor("claude-code");

    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    await connector.disconnect(ADDRESS);
    const actualBackup = await fileSystem.readFile(`${file}.flex-patchbay.bak`, "utf8");
    const actualRestored = await fileSystem.readFile(file, "utf8");

    expect(actualBackup).toBe(original);
    expect(actualRestored).toBe(original);
  });

  it("keeps the byte order mark, CRLF endings and tab indentation of the file", async () => {
    const original = '﻿{\r\n\t"theme": "dark"\r\n}\r\n';
    const file = await writeHomeFile(".claude/settings.json", original);
    const connector = connectorFor("claude-code");

    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    const actualConnected = await fileSystem.readFile(file, "utf8");
    await connector.disconnect(ADDRESS);
    const actualRestored = await fileSystem.readFile(file, "utf8");

    expect(actualConnected.startsWith('﻿{\r\n\t"theme"')).toBe(true);
    expect(actualRestored).toBe(original);
  });

  it("leaves a value the user changed by hand after Connect", async () => {
    const file = await writeHomeFile(
      ".claude/settings.json",
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://corp.example" } }),
    );
    const connector = connectorFor("claude-code");

    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    const connected = (await readJson(file)) as { env: Record<string, string> };
    connected.env.ANTHROPIC_BASE_URL = "https://new.example";
    await fileSystem.writeFile(file, JSON.stringify(connected));
    await connector.disconnect(ADDRESS);
    const actualSettings = await readJson(file);

    const expectedSettings = { env: { ANTHROPIC_BASE_URL: "https://new.example" } };

    expect(actualSettings).toEqual(expectedSettings);
  });

  it("refuses to act while its record of previous values is damaged", async () => {
    const file = await writeHomeFile(
      ".claude/settings.json",
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://corp.example" } }),
    );
    const connector = connectorFor("claude-code");

    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    await fileSystem.writeFile(path.join(settingsDirectory, "secrets.enc"), "{ trunc");
    const actualConnect = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: "fast",
    });
    const actualDisconnect = await connector.disconnect(ADDRESS);
    const actualSettings = (await readJson(file)) as { env: Record<string, string> };

    expect(actualConnect.isOk).toBe(false);
    expect(actualDisconnect.isOk).toBe(false);
    expect(actualSettings.env.ANTHROPIC_BASE_URL).toBe(ADDRESS);
  });

  it("refuses to act while a harnesses.json from before the vault is damaged", async () => {
    await writeHomeFile(".claude/settings.json", JSON.stringify({ env: {} }));
    await fileSystem.mkdir(settingsDirectory, { recursive: true });
    await fileSystem.writeFile(path.join(settingsDirectory, "harnesses.json"), "{ trunc");
    const connector = connectorFor("claude-code");

    const actual = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });

    expect(actual.isOk).toBe(false);
  });

  it("moves a harnesses.json from before the vault into the vault on the next save", async () => {
    const file = await writeHomeFile(
      ".claude/settings.json",
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: ADDRESS, ANTHROPIC_AUTH_TOKEN: "x" } }),
    );
    const legacy = path.join(settingsDirectory, "harnesses.json");
    const record = {
      "claude-code": {
        fileExisted: true,
        createdContainers: [],
        values: {
          "env/ANTHROPIC_BASE_URL": {
            previous: { isSet: true, value: "https://corp.example" },
            written: ADDRESS,
          },
        },
      },
    };
    await fileSystem.mkdir(settingsDirectory, { recursive: true });
    await fileSystem.writeFile(legacy, JSON.stringify(record));
    const connector = connectorFor("claude-code");

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    const hasLegacy = await fileSystem.stat(legacy).then(
      () => true,
      () => false,
    );
    const disconnected = await connector.disconnect(ADDRESS);
    const actualSettings = (await readJson(file)) as { env: Record<string, string> };

    expect(hasLegacy).toBe(false);
    expect(disconnected.isOk).toBe(true);
    expect(actualSettings.env.ANTHROPIC_BASE_URL).toBe("https://corp.example");
  });

  it("refuses to disconnect without a record when the file points to this proxy", async () => {
    await writeHomeFile(
      ".claude/settings.json",
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: ADDRESS } }),
    );
    const connector = connectorFor("claude-code");

    const actual = await connector.disconnect(ADDRESS);

    expect(actual.isOk).toBe(false);
  });

  it("reports another address when the file was connected through a different port", async () => {
    await writeHomeFile(".claude/settings.json", "{}");
    const connector = connectorFor("claude-code");

    await connector.connect({
      address: "http://127.0.0.1:4300",
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    const actual = await connector.inspect({ address: ADDRESS, token: TOKEN, models: NO_MODELS });

    expect(actual.state).toBe("other-address");
  });

  it("adds a picker row per offered model after the user's own rows, and Disconnect gives the file back byte for byte", async () => {
    const ownRow = { model: "nemotron", label: "My Nemotron" };
    const original = `${JSON.stringify({ modelPicker: { options: [ownRow] }, theme: "dark" }, null, 2)}\n`;
    const file = await writeHomeFile(".claude/settings.json", original);
    const connector = connectorFor("claude-code");
    const models = [ROUTE_MODEL, FREE_MODEL];

    await connector.connect({ address: ADDRESS, token: TOKEN, models, model: undefined });
    const actualSettings = (await readJson(file)) as { modelPicker: unknown };
    const actualView = await connector.inspect({ address: ADDRESS, token: TOKEN, models });
    await connector.disconnect(ADDRESS);
    const actualRestored = await fileSystem.readFile(file, "utf8");

    const expectedPicker = { options: [ownRow, pickerRow(FREE_MODEL)] };

    expect(actualSettings.modelPicker).toEqual(expectedPicker);
    expect(actualView.state).toBe("connected");
    expect(actualRestored).toBe(original);
  });

  it("marks rows written for other models as outdated, and Apply again replaces only its own rows", async () => {
    const ownRow = { model: "my-gateway-model" };
    const file = await writeHomeFile(
      ".claude/settings.json",
      JSON.stringify({ modelPicker: { options: [ownRow] } }),
    );
    const connector = connectorFor("claude-code");
    const later = [FREE_MODEL];

    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: [ROUTE_MODEL],
      model: undefined,
    });
    const actualStale = await connector.inspect({ address: ADDRESS, token: TOKEN, models: later });
    await connector.connect({ address: ADDRESS, token: TOKEN, models: later, model: undefined });
    const actualCurrent = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: later,
    });
    const actualSettings = (await readJson(file)) as { modelPicker: unknown };

    const expectedPicker = { options: [ownRow, pickerRow(FREE_MODEL)] };

    expect(actualStale.state).toBe("outdated-setup");
    expect(actualCurrent.state).toBe("connected");
    expect(actualSettings.modelPicker).toEqual(expectedPicker);
  });

  it("shows a file connected before the picker rows as outdated, and removes the rows it added on Disconnect", async () => {
    const file = await writeHomeFile(".claude/settings.json", JSON.stringify({ theme: "dark" }));
    const connector = connectorFor("claude-code");
    const models = [ROUTE_MODEL];

    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    const actualBefore = await connector.inspect({ address: ADDRESS, token: TOKEN, models });
    await connector.connect({ address: ADDRESS, token: TOKEN, models, model: undefined });
    const actualAfter = await connector.inspect({ address: ADDRESS, token: TOKEN, models });
    await connector.disconnect(ADDRESS);
    const actualSettings = await readJson(file);

    const expectedSettings = { theme: "dark" };

    expect(actualBefore.state).toBe("outdated-setup");
    expect(actualAfter.state).toBe("connected");
    expect(actualSettings).toEqual(expectedSettings);
  });

  it("keeps a row the user added after Connect through later Connects and Disconnect", async () => {
    const firstRow = { model: "first" };
    const addedRow = { model: "added-by-hand" };
    const file = await writeHomeFile(
      ".claude/settings.json",
      JSON.stringify({ modelPicker: { options: [firstRow] } }),
    );
    const connector = connectorFor("claude-code");
    const request = { address: ADDRESS, token: TOKEN, models: [ROUTE_MODEL], model: undefined };

    await connector.connect(request);
    const edited = (await readJson(file)) as { modelPicker: { options: unknown[] } };
    edited.modelPicker.options.push(addedRow);
    await fileSystem.writeFile(file, JSON.stringify(edited, null, 2));
    await connector.connect(request);
    await connector.connect(request);
    const actualConnected = (await readJson(file)) as { modelPicker: unknown };
    await connector.disconnect(ADDRESS);
    const actualDisconnected = (await readJson(file)) as { modelPicker: unknown };

    const expectedConnected = { options: [firstRow, addedRow, pickerRow(ROUTE_MODEL)] };
    const expectedDisconnected = { options: [firstRow, addedRow] };

    expect(actualConnected.modelPicker).toEqual(expectedConnected);
    expect(actualDisconnected.modelPicker).toEqual(expectedDisconnected);
  });

  it("removes its rows when no model is offered any more, and is not outdated then", async () => {
    const ownRow = { model: "mine" };
    const file = await writeHomeFile(
      ".claude/settings.json",
      JSON.stringify({ modelPicker: { options: [ownRow] } }),
    );
    const connector = connectorFor("claude-code");

    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: [ROUTE_MODEL],
      model: undefined,
    });
    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    const actualSettings = (await readJson(file)) as { modelPicker: unknown };
    const actualView = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
    });

    const expectedPicker = { options: [ownRow] };

    expect(actualSettings.modelPicker).toEqual(expectedPicker);
    expect(actualView.state).toBe("connected");
  });

  it.each([
    ["a modelPicker that is not an object", { modelPicker: true }],
    ["options that are not a list", { modelPicker: { options: { mine: 1 } } }],
  ])("leaves %s alone, and Disconnect gives the file back byte for byte", async (_, settings) => {
    const original = `${JSON.stringify(settings, null, 2)}\n`;
    const file = await writeHomeFile(".claude/settings.json", original);
    const connector = connectorFor("claude-code");
    const target = { address: ADDRESS, token: TOKEN, models: [ROUTE_MODEL] };

    await connector.connect({ ...target, model: undefined });
    const actualView = await connector.inspect(target);
    await connector.disconnect(ADDRESS);
    const actualRestored = await fileSystem.readFile(file, "utf8");

    expect(actualView.state).toBe("connected");
    expect(actualRestored).toBe(original);
  });

  it("previews the picker rows next to the env block", () => {
    const connector = connectorFor("claude-code");

    const actualPreview = connector.preview({
      address: ADDRESS,
      token: "••••oken",
      models: [ROUTE_MODEL],
      model: undefined,
    });
    const actualText = JSON.parse(actualPreview[0]?.text ?? "{}") as { modelPicker: unknown };

    const expectedPicker = { options: [pickerRow(ROUTE_MODEL)] };

    expect(actualText.modelPicker).toEqual(expectedPicker);
  });

  it("refuses a settings file that is not valid JSON and leaves it untouched", async () => {
    const file = await writeHomeFile(".claude/settings.json", "{ broken");
    const connector = connectorFor("claude-code");

    const connected = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: undefined,
    });
    const actualText = await fileSystem.readFile(file, "utf8");
    const actualView = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
    });

    const expectedText = "{ broken";

    expect(connected.isOk).toBe(false);
    expect(actualText).toBe(expectedText);
    expect(actualView.state).toBe("unreadable");
  });
});

// why: regression for 2026-11-25, when Connect re-emitted the developer's 2,051-line config.yaml and changed about 850 lines of comment spacing
const HERMES_LIKE_CONFIG = [
  "# Hermes Agent configuration",
  "model:",
  "  # Default model to use (can be overridden with --model flag)",
  '  default: "auto"',
  "",
  "  # Inference provider selection:",
  '  #   "auto"         - Auto-detect from credentials (default)',
  '  provider: "auto"   # keep this note',
  " # a comment with one leading space",
  "",
  "terminal:",
  "  #  two spaces after the hash",
  "  shell: bash",
  "",
].join("\n");

describe("Hermes connector", () => {
  it("changes only the lines it owns, and Disconnect gives the file back byte for byte", async () => {
    const file = await writeHomeFile(".hermes/config.yaml", HERMES_LIKE_CONFIG);
    const connector = connectorFor("hermes");

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    const actualConnected = await fileSystem.readFile(file, "utf8");
    await connector.disconnect(ADDRESS);
    const actualRestored = await fileSystem.readFile(file, "utf8");

    const expectedConnected = [
      "# Hermes Agent configuration",
      "model:",
      "  # Default model to use (can be overridden with --model flag)",
      '  default: "fast"',
      "",
      "  # Inference provider selection:",
      '  #   "auto"         - Auto-detect from credentials (default)',
      '  provider: "custom:flex-patchbay"   # keep this note',
      " # a comment with one leading space",
      "",
      "terminal:",
      "  #  two spaces after the hash",
      "  shell: bash",
      "providers:",
      "  flex-patchbay:",
      `    api: ${ADDRESS}/v1`,
      `    api_key: ${TOKEN}`,
      "    name: Flex Patchbay",
      "",
    ].join("\n");

    expect(actualConnected).toBe(expectedConnected);
    expect(actualRestored).toBe(HERMES_LIKE_CONFIG);
  });

  it("adds a named Flex Patchbay provider, selects it under model and keeps comments and other keys", async () => {
    const file = await writeHomeFile(
      ".hermes/config.yaml",
      "# my settings\nmodel:\n  default: old-model # keep me\n  provider: openrouter\nterminal:\n  shell: bash\n",
    );
    const connector = connectorFor("hermes");

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    const actualText = await fileSystem.readFile(file, "utf8");
    const actualView = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
    });

    expect(actualText).toContain("# my settings");
    expect(actualText).toContain("provider: custom:flex-patchbay");
    expect(actualText).toContain(`providers:\n  flex-patchbay:\n    api: ${ADDRESS}/v1\n`);
    expect(actualText).toContain("    name: Flex Patchbay");
    expect(actualText).toContain("default: fast # keep me");
    expect(actualText).toContain("shell: bash");
    expect(actualView).toMatchObject({ state: "connected", model: "fast" });
  });

  it("puts the previous model settings back on Disconnect", async () => {
    const file = await writeHomeFile(
      ".hermes/config.yaml",
      "model:\n  default: old-model\n  provider: openrouter\n",
    );
    const connector = connectorFor("hermes");

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    await connector.disconnect(ADDRESS);
    const actualText = await fileSystem.readFile(file, "utf8");

    const expectedText = "model:\n  default: old-model\n  provider: openrouter\n";

    expect(actualText).toBe(expectedText);
  });

  it("keeps the byte order mark and CRLF endings of config.yaml through Connect and Disconnect", async () => {
    const original = "﻿# mine\r\nterminal:\r\n  shell: bash\r\n";
    const file = await writeHomeFile(".hermes/config.yaml", original);
    const connector = connectorFor("hermes");

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    const actualConnected = await fileSystem.readFile(file, "utf8");
    await connector.disconnect(ADDRESS);
    const actualRestored = await fileSystem.readFile(file, "utf8");

    expect(actualConnected).toContain("\r\nproviders:\r\n  flex-patchbay:\r\n");
    expect(actualConnected).toContain("\r\nmodel:\r\n  provider: custom:flex-patchbay\r\n");
    expect(actualRestored).toBe(original);
  });

  it("moves a file connected by 0.9.1 to the named provider and still restores the original", async () => {
    const original = "model:\n  default: old-model\n  provider: openrouter\n";
    const connectedBy091 = [
      "model:",
      "  default: fast",
      "  provider: custom",
      `  base_url: ${ADDRESS}/v1`,
      `  api_key: ${TOKEN}`,
      "",
    ].join("\n");
    const file = await writeHomeFile(".hermes/config.yaml", connectedBy091);
    await saveLegacyRecord("hermes", {
      fileExisted: true,
      createdContainers: [],
      values: {
        "model/provider": { previous: { isSet: true, value: "openrouter" }, written: "custom" },
        "model/base_url": { previous: { isSet: false }, written: `${ADDRESS}/v1` },
        "model/default": { previous: { isSet: true, value: "old-model" }, written: "fast" },
        "model/api_key": { previous: { isSet: false }, written: TOKEN },
      },
    });
    const connector = connectorFor("hermes");

    const actualBefore = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
    });
    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    const actualMigrated = await fileSystem.readFile(file, "utf8");
    const actualAfter = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
    });
    await connector.disconnect(ADDRESS);
    const actualRestored = await fileSystem.readFile(file, "utf8");

    const expectedMigrated = [
      "model:",
      "  default: fast",
      "  provider: custom:flex-patchbay",
      "providers:",
      "  flex-patchbay:",
      `    api: ${ADDRESS}/v1`,
      `    api_key: ${TOKEN}`,
      "    name: Flex Patchbay",
      "",
    ].join("\n");

    expect(actualBefore.state).toBe("other-address");
    expect(actualMigrated).toBe(expectedMigrated);
    expect(actualAfter).toMatchObject({ state: "connected", model: "fast" });
    expect(actualRestored).toBe(original);
  });

  it("fills an empty providers key and gives the file back on Disconnect", async () => {
    const original = "providers:\n# my providers go here\nmodel:\n  default: old\n";
    const file = await writeHomeFile(".hermes/config.yaml", original);
    const connector = connectorFor("hermes");

    const actualConnect = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: "fast",
    });
    const actualView = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
    });
    await connector.disconnect(ADDRESS);
    const actualRestored = await fileSystem.readFile(file, "utf8");

    expect(actualConnect.isOk).toBe(true);
    expect(actualView.state).toBe("connected");
    expect(actualRestored).toBe(original);
  });

  it("refuses an alias on a key it writes, and a scalar flex-patchbay entry, leaving the file alone", async () => {
    const aliased = "base: &b old\nmodel:\n  default: *b\n";
    const scalarEntry = "providers:\n  flex-patchbay: old\n";
    const connector = connectorFor("hermes");

    const aliasFile = await writeHomeFile(".hermes/config.yaml", aliased);
    const actualAlias = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: "fast",
    });
    const actualAliasText = await fileSystem.readFile(aliasFile, "utf8");
    await writeHomeFile(".hermes/config.yaml", scalarEntry);
    const actualScalar = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: "fast",
    });

    const expectedAliasHint = "alias";
    const expectedScalarHint = "not a mapping";

    expect(actualAlias.isOk ? "" : actualAlias.error.reason).toContain(expectedAliasHint);
    expect(actualAliasText).toBe(aliased);
    expect(actualScalar.isOk ? "" : actualScalar.error.reason).toContain(expectedScalarHint);
  });

  it("requires a model", async () => {
    const connector = connectorFor("hermes");

    const actual = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: " ",
    });

    expect(actual.isOk).toBe(false);
  });
});

describe("OpenCode connector", () => {
  const OPENCODE_FILE = [
    "{",
    "  // my own settings",
    '  "$schema": "https://opencode.ai/config.json",',
    '  "model": "anthropic/claude-sonnet-5-5",',
    '  "providers": {',
    '    "company": { "package": "@opencode/ai/providers/openai-compatible" }, // keep me',
    "  },",
    "}",
    "",
  ].join("\n");

  it("writes the provider block and model, keeps comments, and Disconnect gives the file back", async () => {
    const file = await writeHomeFile(".config/opencode/opencode.jsonc", OPENCODE_FILE);
    const connector = connectorFor("opencode");

    const connected = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: [ROUTE_MODEL, FREE_MODEL],
      model: "nemotron",
    });
    const actualText = await fileSystem.readFile(file, "utf8");
    const actualView = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: [ROUTE_MODEL, FREE_MODEL],
    });
    const disconnected = await connector.disconnect(ADDRESS);
    const actualRestored = await fileSystem.readFile(file, "utf8");

    const expectedProvider = {
      name: "Flex Patchbay",
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: `${ADDRESS}/v1`, apiKey: TOKEN },
      models: {
        nemotron: { modelID: "nemotron", name: "nemotron", capabilities: { tools: true } },
        "zai/glm-4.5-flash": {
          modelID: "zai/glm-4.5-flash",
          name: "glm-4.5-flash · Z.ai · free",
          capabilities: { tools: true },
        },
      },
    };
    const { parse } = await import("jsonc-parser");
    const actualConfig = parse(actualText) as { model: string; providers: Record<string, unknown> };

    expect(connected.isOk).toBe(true);
    expect(actualText).toContain("// my own settings");
    expect(actualText).toContain("// keep me");
    expect(actualConfig.model).toBe("flex-patchbay/nemotron");
    expect(actualConfig.providers["flex-patchbay"]).toEqual(expectedProvider);
    expect(actualView.state).toBe("connected");
    expect(actualView.model).toBe("nemotron");
    expect(disconnected.isOk).toBe(true);
    expect(actualRestored).toBe(OPENCODE_FILE);
  });

  it("creates opencode.json when there is none, and removes it on Disconnect", async () => {
    const file = path.join(home, ".config", "opencode", "opencode.json");
    const connector = connectorFor("opencode");

    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: [ROUTE_MODEL],
      model: undefined,
    });
    const actualCreated = await readJson(file);
    await connector.disconnect(ADDRESS);
    const actualExists = await fileSystem.stat(file).then(
      () => true,
      () => false,
    );

    expect(actualCreated).toHaveProperty(["providers", "flex-patchbay", "package"]);
    expect(actualCreated).not.toHaveProperty("model");
    expect(actualExists).toBe(false);
  });

  it("shows the file as outdated when the offered models change", async () => {
    await writeHomeFile(".config/opencode/opencode.json", "{}\n");
    const connector = connectorFor("opencode");

    await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: [ROUTE_MODEL],
      model: undefined,
    });
    const actualView = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: [ROUTE_MODEL, FREE_MODEL],
    });

    expect(actualView.state).toBe("outdated-setup");
  });

  it("follows OPENCODE_CONFIG and refuses a providers key that is not an object", async () => {
    const file = await writeHomeFile("elsewhere/opencode.json", '{ "providers": "none" }\n');
    const connector = connectorFor("opencode", { OPENCODE_CONFIG: file });

    const actual = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: [ROUTE_MODEL],
      model: undefined,
    });
    const actualText = await fileSystem.readFile(file, "utf8");

    expect(actual.isOk).toBe(false);
    expect(actualText).toBe('{ "providers": "none" }\n');
  });
});

describe("Codex connector", () => {
  it("appends the provider block, writes the profile and reports connected", async () => {
    const config = await writeHomeFile(
      ".codex/config.toml",
      'model = "gpt-5.5"\n\n[tui]\ntheme = "dark"\n',
    );
    const connector = connectorFor("codex");

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    const actualConfig = await fileSystem.readFile(config, "utf8");
    const actualProfile = await fileSystem.readFile(
      path.join(home, ".codex", "flex-patchbay.config.toml"),
      "utf8",
    );
    const actualView = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
    });

    expect(
      actualConfig.startsWith('model = "gpt-5.5"\n\n[tui]\ntheme = "dark"\n\n# >>> flex-patchbay'),
    ).toBe(true);
    expect(actualConfig).toContain(`base_url = "${ADDRESS}/v1"`);
    expect(actualProfile).toContain('model = "fast"');
    expect(actualProfile).toContain('model_provider = "flex-patchbay"');
    expect(actualView).toMatchObject({
      state: "connected",
      model: "fast",
      runHint: "codex --profile flex-patchbay",
    });
  });

  it("turns off the hosted web search the proxy cannot run", async () => {
    const connector = connectorFor("codex");

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });

    const expectedLine = 'web_search = "disabled"';
    const actualProfile = await fileSystem.readFile(
      path.join(home, ".codex", "flex-patchbay.config.toml"),
      "utf8",
    );

    expect(actualProfile.split("\n")).toContain(expectedLine);
  });

  it("shows a profile written before 0.7.0 as outdated, and Apply again brings it up to date", async () => {
    const connector = connectorFor("codex");
    const profile = path.join(home, ".codex", "flex-patchbay.config.toml");
    const target = { address: ADDRESS, token: TOKEN, models: NO_MODELS };

    await connector.connect({ ...target, model: "fast" });
    const written = await fileSystem.readFile(profile, "utf8");
    await fileSystem.writeFile(profile, written.replace('web_search = "disabled"\n', ""));
    const actualOld = await connector.inspect(target);
    await connector.connect({ ...target, model: "fast" });
    const actualNew = await connector.inspect(target);

    expect(actualOld.state).toBe("outdated-setup");
    expect(actualNew.state).toBe("connected");
  });

  it("keeps a profile with a line the user added, or a model line they rewrote, as connected", async () => {
    const connector = connectorFor("codex");
    const profile = path.join(home, ".codex", "flex-patchbay.config.toml");
    const target = { address: ADDRESS, token: TOKEN, models: NO_MODELS };

    await connector.connect({ ...target, model: "fast" });
    const written = await fileSystem.readFile(profile, "utf8");
    await fileSystem.writeFile(
      profile,
      `${written.replace('model = "fast"', "model = 'fast' # mine")}model_reasoning_effort = "low"\n`,
    );
    const actualView = await connector.inspect(target);

    expect(actualView.state).toBe("connected");
  });

  it("removes the block and the profile on Disconnect, leaving the rest as it was", async () => {
    const original = 'model = "gpt-5.5"\n\n[tui]\ntheme = "dark"\n';
    const config = await writeHomeFile(".codex/config.toml", original);
    const connector = connectorFor("codex");

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    await connector.connect({
      address: "http://127.0.0.1:4300",
      token: TOKEN,
      models: NO_MODELS,
      model: "fast",
    });
    await connector.disconnect(ADDRESS);
    const actualConfig = await fileSystem.readFile(config, "utf8");
    const actualProfileExists = await fileSystem
      .access(path.join(home, ".codex", "flex-patchbay.config.toml"))
      .then(() => true)
      .catch(() => false);

    expect(actualConfig).toBe(original);
    expect(actualProfileExists).toBe(false);
  });

  it.each([
    ["a table header", '[model_providers.flex-patchbay]\nbase_url = "x"\n'],
    ["a spaced, quoted header", "[ model_providers.'flex-patchbay' ]\nbase_url = \"x\"\n"],
    ["a dotted key", 'model_providers.flex-patchbay.base_url = "x"\n'],
    ["an inline table", '[model_providers]\nflex-patchbay = { base_url = "x" }\n'],
    ["a sub-table header", '[model_providers."flex-patchbay".headers]\nx = "y"\n'],
  ])(
    "refuses a provider of the same name defined as %s, and leaves the file alone",
    async (_form, text) => {
      const config = await writeHomeFile(".codex/config.toml", text);
      const connector = connectorFor("codex");

      const actual = await connector.connect({
        address: ADDRESS,
        token: TOKEN,
        models: NO_MODELS,
        model: "fast",
      });
      const actualText = await fileSystem.readFile(config, "utf8");

      expect(actual.isOk).toBe(false);
      expect(actualText).toBe(text);
    },
  );

  it("accepts a provider table of another name", async () => {
    await writeHomeFile(".codex/config.toml", '[model_providers.ollama]\nbase_url = "x"\n');
    const connector = connectorFor("codex");

    const actual = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: "fast",
    });

    expect(actual.isOk).toBe(true);
  });

  it("restores a file without a final newline, with CRLF and a byte order mark, exactly", async () => {
    const withoutNewline = 'model = "gpt-5.5"';
    const windows = '﻿model = "gpt-5.5"\r\n\r\n[tui]\r\ntheme = "dark"\r\n';
    const connector = connectorFor("codex");
    const config = path.join(home, ".codex", "config.toml");
    const results: string[] = [];

    for (const original of [withoutNewline, windows]) {
      await writeHomeFile(".codex/config.toml", original);
      await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
      results.push(
        (await connector.inspect({ address: ADDRESS, token: TOKEN, models: NO_MODELS })).state,
      );
      await connector.disconnect(ADDRESS);
      results.push(await fileSystem.readFile(config, "utf8"));
    }

    const expected = ["connected", `${withoutNewline}\n`, "connected", windows];

    expect(results).toEqual(expected);
  });

  it("removes a config.toml it created, and refuses a profile it did not write", async () => {
    const connector = connectorFor("codex");
    const config = path.join(home, ".codex", "config.toml");

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    await connector.disconnect(ADDRESS);
    const actualConfigExists = await fileSystem.access(config).then(
      () => true,
      () => false,
    );
    await writeHomeFile(".codex/flex-patchbay.config.toml", 'model = "mine"\n');
    const actualForeign = await connector.connect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
      model: "fast",
    });

    expect(actualConfigExists).toBe(false);
    expect(actualForeign.isOk).toBe(false);
  });

  it("follows CODEX_HOME", async () => {
    const codexHome = path.join(root, "codex-home");
    const connector = connectorFor("codex", { CODEX_HOME: codexHome });

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    const actualView = await connector.inspect({
      address: ADDRESS,
      token: TOKEN,
      models: NO_MODELS,
    });

    expect(actualView.files[0]).toBe(path.join(codexHome, "config.toml"));
    expect(actualView.state).toBe("connected");
  });
});

describe("harness API", () => {
  it("lists the four harnesses and connects one by id", async () => {
    const api = createHarnessApi({
      address: ADDRESS,
      readToken: async () => ({ isOk: true as const, value: TOKEN }),
      readOfferedModels: async () => [ROUTE_MODEL],
      connectors: createHarnessConnectors({
        homeDirectory: home,
        settingsDirectory,
        vault,
        platform: "linux",
        environment: {},
      }),
    });

    const listed = (await (await api.request("/api/harnesses")).json()) as {
      data: { id: string }[];
    };
    const offered = (await (await api.request("/api/models")).json()) as { data: unknown };
    const connected = await api.request("/api/harnesses/hermes/connect", {
      method: "POST",
      body: JSON.stringify({ model: "fast" }),
    });
    const connectedBody = (await connected.json()) as { data: { state: string } };
    const unknown = await api.request("/api/harnesses/cursor/connect", { method: "POST" });
    const multiline = await api.request("/api/harnesses/hermes/connect", {
      method: "POST",
      body: JSON.stringify({ model: "fast\nevil: 1" }),
    });

    const expectedIds = ["claude-code", "codex", "hermes", "opencode"];
    const actualIds = listed.data.map((harness) => harness.id);
    const expectedOffered = [ROUTE_MODEL];

    expect(actualIds).toEqual(expectedIds);
    expect(offered.data).toEqual(expectedOffered);
    expect(connectedBody.data.state).toBe("connected");
    expect(unknown.status).toBe(404);
    expect(multiline.status).toBe(400);
  });

  it("previews and disconnects through the API, and refuses control characters in a model", async () => {
    const api = createHarnessApi({
      address: ADDRESS,
      readToken: async () => ({ isOk: true as const, value: TOKEN }),
      readOfferedModels: async () => [],
      connectors: createHarnessConnectors({
        homeDirectory: home,
        settingsDirectory,
        vault,
        platform: "linux",
        environment: {},
      }),
    });
    const post = (route: string, body?: unknown) =>
      api.request(route, {
        method: "POST",
        body: body === undefined ? undefined : JSON.stringify(body),
      });

    const preview = (await (
      await post("/api/harnesses/codex/preview", { model: "fast" })
    ).json()) as {
      data: { file: string; text: string }[];
    };
    await post("/api/harnesses/hermes/connect", { model: "fast" });
    const disconnected = (await (await post("/api/harnesses/hermes/disconnect")).json()) as {
      data: { state: string };
    };
    const control = await post("/api/harnesses/codex/connect", { model: "fast" });

    const expectedPreviewFiles = 2;
    const expectedControlStatus = 400;

    expect(preview.data.length).toBe(expectedPreviewFiles);
    expect(preview.data[1]?.text).toContain('model = "fast"');
    expect(disconnected.data.state).toBe("not-connected");
    expect(control.status).toBe(expectedControlStatus);
  });
});

describe("access token in harness files", () => {
  it.each(["claude-code", "codex", "hermes"] as const)(
    "reports %s as outdated when its file carries another token",
    async (id) => {
      const connector = connectorFor(id);

      await connector.connect({
        address: ADDRESS,
        token: "old-token",
        models: NO_MODELS,
        model: "fast",
      });
      const actualOld = await connector.inspect({
        address: ADDRESS,
        token: TOKEN,
        models: NO_MODELS,
      });
      await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
      const actualNew = await connector.inspect({
        address: ADDRESS,
        token: TOKEN,
        models: NO_MODELS,
      });

      expect(actualOld.state).toBe("outdated-token");
      expect(actualNew.state).toBe("connected");
    },
  );

  it("writes the token as a bearer header in the Codex provider block", async () => {
    const connector = connectorFor("codex");

    await connector.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    const actualConfig = await fileSystem.readFile(
      path.join(home, ".codex", "config.toml"),
      "utf8",
    );

    expect(actualConfig).toContain(`http_headers = { Authorization = "Bearer ${TOKEN}" }`);
  });
});

describe("harness record in the vault", () => {
  it("keeps both originals when two harnesses connect at the same time", async () => {
    const hermesFile = await writeHomeFile(
      ".hermes/config.yaml",
      "model:\n  provider: custom\n  api_key: orig-hermes-key\n",
    );
    await writeHomeFile(
      ".claude/settings.json",
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://corp.example" } }),
    );
    const claude = connectorFor("claude-code");
    const hermes = connectorFor("hermes");

    await Promise.all([
      claude.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: undefined }),
      hermes.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" }),
    ]);
    const disconnected = await hermes.disconnect(ADDRESS);
    const actualHermes = await fileSystem.readFile(hermesFile, "utf8");

    expect(disconnected.isOk).toBe(true);
    expect(actualHermes).toContain("api_key: orig-hermes-key");
    expect(actualHermes).not.toContain(TOKEN);
  });
});

describe("harness record per file", () => {
  const HERMES_FILE = ["model:", "  default: old-model", "  provider: openrouter", ""].join("\n");
  const CONNECT_FAST = { address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" };
  const TARGET = { address: ADDRESS, token: TOKEN, models: NO_MODELS };

  it("keeps a record for each HERMES_HOME, and each file comes back byte for byte", async () => {
    const first = await writeHomeFile("first/config.yaml", HERMES_FILE);
    const second = await writeHomeFile("second/config.yaml", `# second\n${HERMES_FILE}`);
    const expectedFirst = await sha256Of(first);
    const expectedSecond = await sha256Of(second);
    const firstConnector = connectorFor("hermes", { HERMES_HOME: path.dirname(first) });
    const secondConnector = connectorFor("hermes", { HERMES_HOME: path.dirname(second) });

    await firstConnector.connect(CONNECT_FAST);
    await secondConnector.connect(CONNECT_FAST);
    const firstDisconnect = await firstConnector.disconnect(ADDRESS);
    const secondDisconnect = await secondConnector.disconnect(ADDRESS);
    const actualFirst = await sha256Of(first);
    const actualSecond = await sha256Of(second);

    expect(firstDisconnect.isOk).toBe(true);
    expect(secondDisconnect.isOk).toBe(true);
    expect(actualFirst).toBe(expectedFirst);
    expect(actualSecond).toBe(expectedSecond);
  });

  it("does not apply a record of one HERMES_HOME to another file", async () => {
    const first = await writeHomeFile("first/config.yaml", HERMES_FILE);
    const other = await writeHomeFile("other/config.yaml", HERMES_FILE);
    const firstConnector = connectorFor("hermes", { HERMES_HOME: path.dirname(first) });
    const otherConnector = connectorFor("hermes", { HERMES_HOME: path.dirname(other) });

    await firstConnector.connect(CONNECT_FAST);
    const actualView = await otherConnector.inspect(TARGET);
    const actualDisconnect = await otherConnector.disconnect(ADDRESS);
    const actualOther = await fileSystem.readFile(other, "utf8");

    expect(actualView.state).toBe("not-connected");
    expect(actualDisconnect.isOk).toBe(true);
    expect(actualOther).toBe(HERMES_FILE);
  });

  it("gives a record from before 0.12.0 to the default file only", async () => {
    const defaultFile = await writeHomeFile(".hermes/config.yaml", HERMES_FILE);
    const moved = path.join(home, "moved", "config.yaml");
    const defaultConnector = connectorFor("hermes");
    const movedConnector = connectorFor("hermes", { HERMES_HOME: path.dirname(moved) });

    await defaultConnector.connect(CONNECT_FAST);
    const connected = await fileSystem.readFile(defaultFile, "utf8");
    const sealed = await vault.read();
    const perFile = sealed.isOk
      ? (sealed.value.harnessFiles?.hermes as Record<string, unknown>)
      : {};
    await vault.change(({ harnessFiles: _perFile, ...contents }) => {
      const legacy = { ...contents, harnesses: { hermes: Object.values(perFile)[0] } };

      return legacy;
    });
    await writeHomeFile("moved/config.yaml", connected);
    const actualMoved = await movedConnector.disconnect(ADDRESS);
    const actualDefault = await defaultConnector.disconnect(ADDRESS);
    const actualText = await fileSystem.readFile(defaultFile, "utf8");

    expect(actualMoved.isOk).toBe(false);
    expect(actualDefault.isOk).toBe(true);
    expect(actualText).toBe(HERMES_FILE);
  });
});

describe("harness refresh", () => {
  it("rewrites an outdated harness with the model it had, and leaves the others alone", async () => {
    const file = path.join(home, ".claude", "settings.json");
    const claudeCode = connectorFor("claude-code");
    const models = [ROUTE_MODEL];
    const connectors = createHarnessConnectors({
      homeDirectory: home,
      settingsDirectory,
      vault,
      platform: "linux",
      environment: {},
    });

    await claudeCode.connect({ address: ADDRESS, token: TOKEN, models: NO_MODELS, model: "fast" });
    const refresher = createHarnessRefresher({
      connectors,
      readTarget: async () => ({ address: ADDRESS, token: TOKEN, models }),
    });
    const actualRefreshed = await refresher.refresh();
    const actualSettings = (await readJson(file)) as {
      env: Record<string, string>;
      modelPicker: unknown;
    };
    const actualCodexExists = await fileSystem.access(path.join(home, ".codex")).then(
      () => true,
      () => false,
    );

    const expectedRefreshed = ["claude-code"];
    const expectedPicker = { options: [pickerRow(ROUTE_MODEL)] };

    expect(actualRefreshed).toEqual(expectedRefreshed);
    expect(actualSettings.env.ANTHROPIC_MODEL).toBe("fast");
    expect(actualSettings.modelPicker).toEqual(expectedPicker);
    expect(actualCodexExists).toBe(false);
  });

  it("refreshes after a save that worked, and never after one that failed", async () => {
    let refreshes = 0;
    const failed: SettingsResult<undefined> = {
      isOk: false,
      error: { file: "x", reason: "y", fix: "z" },
    };
    const settings = watchSettingsChanges(
      {
        load: async () => failed,
        read: async () => failed,
        setKey: async () => ({ isOk: true, value: undefined }),
        removeKey: async () => failed,
        saveProviders: async () => failed,
        saveRoutes: async () => failed,
      } as unknown as SettingsService,
      async () => {
        refreshes += 1;
      },
    );

    await settings.setKey("ZAI_API_KEY", "gsk");
    await settings.removeKey("ZAI_API_KEY");

    const expectedRefreshes = 1;

    expect(refreshes).toBe(expectedRefreshes);
  });
});
