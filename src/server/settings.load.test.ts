import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCooldownTracker } from "./fallback.policy.ts";
import { buildProviderRegistry } from "./provider.registry.ts";
import { resolveRoute } from "./route.resolve.ts";
import { formatSettingsError } from "./settings.contract.ts";
import { loadSettings, loadUserSettings } from "./settings.load.ts";

let settingsDirectory: string;

beforeEach(async () => {
  settingsDirectory = await fileSystem.mkdtemp(path.join(os.tmpdir(), "flex-patchbay-"));
});

afterEach(async () => {
  await fileSystem.rm(settingsDirectory, { recursive: true, force: true });
});

async function writeSettingsFile(name: string, text: string): Promise<string> {
  const file = path.join(settingsDirectory, name);

  await fileSystem.writeFile(file, text);

  return file;
}

describe("loadSettings", () => {
  it("reads keys from .env and the version from settings.json", async () => {
    await writeSettingsFile(
      ".env",
      "# keys\nGROQ_API_KEY=gsk_example\nexport MISTRAL_API_KEY='ms-key'\n",
    );
    await writeSettingsFile("settings.json", '{ "version": 1 }\n');

    const expected = {
      isOk: true,
      value: {
        directory: settingsDirectory,
        keys: { GROQ_API_KEY: "gsk_example", MISTRAL_API_KEY: "ms-key" },
        settings: { version: 1, providers: [], routes: [] },
      },
    };
    const actual = await loadSettings(settingsDirectory);

    expect(actual).toEqual(expected);
  });

  it("accepts a double-quoted value that spans lines", async () => {
    await writeSettingsFile(".env", 'CERT="line one\nline two"\nNEXT_KEY=next\n');

    const expectedKeys = { CERT: "line one\nline two", NEXT_KEY: "next" };
    const actual = await loadSettings(settingsDirectory);
    const actualKeys = actual.isOk ? actual.value.keys : undefined;

    expect(actualKeys).toEqual(expectedKeys);
  });

  it("returns empty settings when the folder has no files", async () => {
    const expected = {
      isOk: true,
      value: {
        directory: settingsDirectory,
        keys: {},
        settings: { version: 1, providers: [], routes: [] },
      },
    };
    const actual = await loadSettings(settingsDirectory);

    expect(actual).toEqual(expected);
  });

  it("returns empty settings when the folder does not exist", async () => {
    const missingDirectory = path.join(settingsDirectory, "not-created");

    const expectedIsOk = true;
    const expectedKeys = {};
    const actual = await loadSettings(missingDirectory);
    const actualKeys = actual.isOk ? actual.value.keys : undefined;

    expect(actual.isOk).toBe(expectedIsOk);
    expect(actualKeys).toEqual(expectedKeys);
  });

  it("names the file and line of a .env line that is not an assignment", async () => {
    const file = await writeSettingsFile(".env", "GROQ_API_KEY=gsk_example\ngsk_pasted_alone\n");

    const expectedError = { file, line: 2 };
    const actual = await loadSettings(settingsDirectory);
    const actualError = actual.isOk ? undefined : actual.error;

    expect(actualError).toMatchObject(expectedError);
  });

  it("reports the opening line of a quoted .env value that never closes", async () => {
    const file = await writeSettingsFile(".env", 'GROQ_API_KEY=gsk_example\nCERT="abc\ngarbage\n');

    const expectedError = { file, line: 2, fix: 'end the value with "' };
    const actual = await loadSettings(settingsDirectory);
    const actualError = actual.isOk ? undefined : actual.error;

    expect(actualError).toMatchObject(expectedError);
  });

  it("names a .env key whose name holds a dash", async () => {
    const file = await writeSettingsFile(".env", "MY-KEY=1\n");

    const expectedError = { file, line: 1, key: "MY-KEY" };
    const actual = await loadSettings(settingsDirectory);
    const actualError = actual.isOk ? undefined : actual.error;

    expect(actualError).toMatchObject(expectedError);
  });

  it("ignores a UTF-8 byte order mark in both files", async () => {
    await writeSettingsFile(".env", "\uFEFFGROQ_API_KEY=gsk_example\n");
    await writeSettingsFile("settings.json", '\uFEFF{ "version": 1 }');

    const expectedKeys = { GROQ_API_KEY: "gsk_example" };
    const actual = await loadSettings(settingsDirectory);
    const actualKeys = actual.isOk ? actual.value.keys : undefined;

    expect(actualKeys).toEqual(expectedKeys);
  });

  it.each([
    ["an unexpected token", '{\n  "version": x\n}\n', 2],
    ["an empty file", "", 1],
    ["a token that also appears inside a string", '{\n  "note": "x",\n  "version": x\n}', 3],
  ])("finds the line of invalid JSON with %s", async (_scenario, text, expectedLine) => {
    await writeSettingsFile("settings.json", text);

    const actual = await loadSettings(settingsDirectory);
    const actualLine = actual.isOk ? undefined : actual.error.line;

    expect(actualLine).toBe(expectedLine);
  });

  it("names the file, the line and the fix of invalid JSON", async () => {
    const file = await writeSettingsFile("settings.json", '{\n  "version": 1,\n}\n');

    const expectedMessageStart = `${file}:3: the file is not valid JSON`;
    const expectedFix = "Fix: correct the JSON at that line";
    const actual = await loadSettings(settingsDirectory);
    const actualMessage = actual.isOk ? "" : formatSettingsError(actual.error);
    const actualMessageStart = actualMessage.slice(0, expectedMessageStart.length);

    expect(actualMessageStart).toBe(expectedMessageStart);
    expect(actualMessage).toContain(expectedFix);
  });

  it("names the version key when settings.json holds another version", async () => {
    const file = await writeSettingsFile("settings.json", '{ "version": 2 }');

    const expectedError = { file, key: "version", fix: 'set "version" to 1' };
    const actual = await loadSettings(settingsDirectory);
    const actualError = actual.isOk ? undefined : actual.error;

    expect(actualError).toMatchObject(expectedError);
  });

  it("refuses a settings.json that is not an object", async () => {
    const file = await writeSettingsFile("settings.json", "[1]");

    const expectedError = { file, reason: "the file holds a JSON value that is not an object" };
    const actual = await loadSettings(settingsDirectory);
    const actualError = actual.isOk ? undefined : actual.error;

    expect(actualError).toMatchObject(expectedError);
  });

  it("reports a settings path that cannot be read as a file", async () => {
    const file = path.join(settingsDirectory, "settings.json");

    await fileSystem.mkdir(file);

    const expectedError = { file, fix: "make sure it is a regular file that your user can read" };
    const actual = await loadSettings(settingsDirectory);
    const actualError = actual.isOk ? undefined : actual.error;

    expect(actualError).toMatchObject(expectedError);
  });
});

describe("loadUserSettings", () => {
  it("loads from the folder FLEX_PATCHBAY_HOME names", async () => {
    await writeSettingsFile(".env", "GROQ_API_KEY=gsk_example\n");

    const host = {
      env: { FLEX_PATCHBAY_HOME: settingsDirectory },
      platform: process.platform,
      homeDirectory: os.homedir(),
    };

    const expectedDirectory = path.normalize(settingsDirectory);
    const expectedKeys = { GROQ_API_KEY: "gsk_example" };
    const actual = await loadUserSettings(host);
    const actualDirectory = actual.isOk ? actual.value.directory : undefined;
    const actualKeys = actual.isOk ? actual.value.keys : undefined;

    expect(actualDirectory).toBe(expectedDirectory);
    expect(actualKeys).toEqual(expectedKeys);
  });

  it("returns the folder error before reading any file", async () => {
    const host = {
      env: { FLEX_PATCHBAY_HOME: "patchbay" },
      platform: process.platform,
      homeDirectory: "",
    };

    const expectedError = { file: "environment", key: "FLEX_PATCHBAY_HOME" };
    const actual = await loadUserSettings(host);
    const actualError = actual.isOk ? undefined : actual.error;

    expect(actualError).toMatchObject(expectedError);
  });
});

describe("loadSettings with providers and routes", () => {
  it("loads a route from disk that resolves to the providers with a key in .env", async () => {
    await writeSettingsFile(".env", "GROQ_API_KEY=gsk_example\n");
    await writeSettingsFile(
      "settings.json",
      JSON.stringify({
        version: 1,
        providers: [{ id: "groq", models: ["openai/gpt-oss-120b"] }],
        routes: [
          {
            model: "claude-*",
            chain: [
              { provider: "google", model: "gemini-3.8-flash" },
              { provider: "groq", model: "openai/gpt-oss-120b" },
            ],
          },
        ],
      }),
    );

    const loaded = await loadSettings(settingsDirectory);
    const registry = loaded.isOk
      ? buildProviderRegistry(loaded.value.settings.providers)
      : undefined;

    const expected = {
      isOk: true,
      value: [
        {
          provider: "groq",
          model: "openai/gpt-oss-120b",
          protocol: "openai-chat",
          baseUrl: "https://api.groq.com/openai/v1",
          apiKey: "gsk_example",
          tier: "free",
        },
      ],
    };
    const actual =
      loaded.isOk && registry?.isOk
        ? resolveRoute({
            requestedModel: "claude-sonnet-5-5",
            routes: loaded.value.settings.routes,
            registry: registry.value,
            keys: loaded.value.keys,
            cooldowns: createCooldownTracker(),
          })
        : undefined;

    expect(actual).toEqual(expected);
  });

  it("returns the validation error with the file and the key path", async () => {
    const file = await writeSettingsFile(
      "settings.json",
      '{ "version": 1, "routes": [{ "model": "*", "chain": [{ "provider": "groqq", "model": "x" }] }] }\n',
    );

    const expectedFile = file;
    const expectedKey = "routes[0].chain[0].provider";
    const actual = await loadSettings(settingsDirectory);
    const actualFile = actual.isOk ? undefined : actual.error.file;
    const actualKey = actual.isOk ? undefined : actual.error.key;

    expect(actualFile).toBe(expectedFile);
    expect(actualKey).toBe(expectedKey);
  });
});
