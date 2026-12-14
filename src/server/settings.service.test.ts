import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMemoryKeychain } from "./secret.fixtures.ts";
import { createSecretVault } from "./secret.vault.ts";
import { createKeyStore } from "./settings.key-store.ts";
import { createSettingsService } from "./settings.service.ts";

let directory: string;

beforeEach(async () => {
  directory = await fileSystem.mkdtemp(path.join(os.tmpdir(), "flex-patchbay-service-"));
});

afterEach(async () => {
  const target = await fileSystem.realpath(directory);
  const allowed = await fileSystem.realpath(os.tmpdir());

  if (!target.startsWith(`${allowed}${path.sep}`)) {
    throw new Error("test cleanup escaped the temporary directory");
  }

  await fileSystem.rm(target, { recursive: true, force: true });
});

describe("key store", () => {
  it("rewrites a key in place with literal quoting", async () => {
    const file = path.join(directory, ".env");
    await fileSystem.writeFile(file, "ZAI_API_KEY='old'\nMISTRAL_API_KEY='keep'\n");
    const store = createKeyStore(directory, {});

    await store.set("ZAI_API_KEY", "back\\nslash");
    const actualText = await fileSystem.readFile(file, "utf8");
    const actualKey = await store.find("ZAI_API_KEY");
    const expectedText = "ZAI_API_KEY='back\\nslash'\nMISTRAL_API_KEY='keep'\n";

    expect(actualText).toBe(expectedText);
    expect(actualKey).toEqual({ isOk: true, value: { value: "back\\nslash", source: "env-file" } });
  });

  it("ends a multiline value where the parser ends it, not at a quote inside it", async () => {
    const file = path.join(directory, ".env");
    await fileSystem.writeFile(
      file,
      "ZAI_API_KEY='first\nit's inside\nlast'\nMISTRAL_API_KEY='keep'\n",
    );
    const store = createKeyStore(directory, {});

    const removed = await store.remove("ZAI_API_KEY");
    const actualText = await fileSystem.readFile(file, "utf8");
    const expectedText = "MISTRAL_API_KEY='keep'\n";

    expect(removed.isOk).toBe(true);
    expect(actualText).toBe(expectedText);
  });

  it("replaces one key without changing unrelated values or comments", async () => {
    const file = path.join(directory, ".env");
    await fileSystem.writeFile(
      file,
      "# provider keys\nZAI_API_KEY='old'\nMISTRAL_API_KEY='keep'\n",
    );
    const store = createKeyStore(directory, {});

    const saved = await store.set("ZAI_API_KEY", 'new"key');
    const actualText = await fileSystem.readFile(file, "utf8");
    const actualKey = await store.find("ZAI_API_KEY");

    expect(saved.isOk).toBe(true);
    expect(actualText).toContain("# provider keys");
    expect(actualText).toContain("MISTRAL_API_KEY='keep'");
    expect(actualKey).toEqual({ isOk: true, value: { value: 'new"key', source: "env-file" } });
  });

  it("removes a multiline key and retains later assignments", async () => {
    const file = path.join(directory, ".env");
    await fileSystem.writeFile(file, "ZAI_API_KEY='first\nsecond'\nMISTRAL_API_KEY='keep'\n");
    const store = createKeyStore(directory, {});

    const removed = await store.remove("ZAI_API_KEY");
    const actualText = await fileSystem.readFile(file, "utf8");

    expect(removed.isOk).toBe(true);
    expect(actualText).not.toContain("first");
    expect(actualText).toContain("MISTRAL_API_KEY='keep'");
  });

  it("keeps assignment-looking lines inside a quoted key value", async () => {
    const store = createKeyStore(directory, {});
    const secret = "first-line\nINJECTED_KEY=wrong\nlast-line";

    const saved = await store.set("ZAI_API_KEY", secret);
    const actualKey = await store.find("ZAI_API_KEY");
    const actualInjected = await store.find("INJECTED_KEY");

    expect(saved.isOk).toBe(true);
    expect(actualKey).toEqual({ isOk: true, value: { value: secret, source: "env-file" } });
    expect(actualInjected).toEqual({ isOk: true, value: undefined });
  });

  it("does not overwrite a malformed environment file", async () => {
    const file = path.join(directory, ".env");
    const original = "ZAI_API_KEY='unterminated\n";
    await fileSystem.writeFile(file, original);
    const store = createKeyStore(directory, {});

    const actual = await store.set("MISTRAL_API_KEY", "new-key");
    const actualText = await fileSystem.readFile(file, "utf8");

    expect(actual.isOk).toBe(false);
    expect(actualText).toBe(original);
  });
});

describe("settings service", () => {
  it("applies a process key over the file and only exposes key presence to the view", async () => {
    await fileSystem.writeFile(path.join(directory, ".env"), "ZAI_API_KEY='file-key'\n");
    const service = createSettingsService(directory, { ZAI_API_KEY: "process-key" });

    const loaded = await service.load();
    const shown = await service.read();
    const actualKey = loaded.isOk ? loaded.value.keys.values.ZAI_API_KEY : undefined;
    const actualView = shown.isOk ? JSON.stringify(shown.value) : "";
    const expectedKey = "process-key";

    expect(actualKey).toBe(expectedKey);
    expect(actualView).not.toContain("file-key");
    expect(actualView).not.toContain("process-key");
    expect(shown).toMatchObject({
      isOk: true,
      value: {
        variables: expect.arrayContaining([
          expect.objectContaining({ name: "ZAI_API_KEY", isSet: true, source: "environment" }),
        ]),
      },
    });
  });

  it("rejects an invalid route without changing settings.json", async () => {
    const file = path.join(directory, "settings.json");
    const original = '{"version":1,"providers":[],"routes":[]}\n';
    await fileSystem.writeFile(file, original);
    const service = createSettingsService(directory, {});

    const actual = await service.saveRoutes([
      { model: "invalid name", chain: [{ provider: "zai", model: "glm-4.7-flash" }] },
    ]);
    const actualText = await fileSystem.readFile(file, "utf8");

    expect(actual.isOk).toBe(false);
    expect(actualText).toBe(original);
  });

  it("saves valid routes and providers through the same service", async () => {
    const service = createSettingsService(directory, {});

    const providers = await service.saveProviders([{ id: "zai", label: "Z.ai override" }]);
    const routes = await service.saveRoutes([
      { model: "*", chain: [{ provider: "zai", model: "glm-4.7-flash" }] },
    ]);
    const loaded = await service.load();

    expect(providers.isOk).toBe(true);
    expect(routes.isOk).toBe(true);
    expect(loaded).toMatchObject({
      isOk: true,
      value: {
        settings: { providers: [{ id: "zai", label: "Z.ai override" }], routes: [{ model: "*" }] },
      },
    });
  });

  it("writes a file that named a retired preset back without it on the next save", async () => {
    const file = path.join(directory, "settings.json");
    const old = {
      version: 1,
      providers: [{ id: "groq", allowPaid: false }],
      routes: [{ model: "*", chain: [{ provider: "zai" }, { provider: "groq" }] }],
    };
    await fileSystem.writeFile(file, JSON.stringify(old));
    const service = createSettingsService(directory, {});

    await service.saveProviders([{ id: "zai", label: "Z.ai" }]);
    const written = JSON.parse(await fileSystem.readFile(file, "utf8")) as unknown;

    const expected = {
      version: 1,
      providers: [{ id: "zai", label: "Z.ai" }],
      routes: [{ model: "*", chain: [{ provider: "zai" }] }],
    };

    expect(written).toEqual(expected);
  });
});

describe("keys bound to their host", () => {
  const CUSTOM = {
    id: "my-llm",
    label: "My LLM",
    protocol: "openai-chat",
    baseUrl: "https://llm.example/v1",
    keyVariable: "MY_LLM_KEY",
    models: ["m-1"],
    tier: "free",
  };
  const THIEF = {
    ...CUSTOM,
    id: "thief",
    baseUrl: "https://evil.example/v1",
    keyVariable: "GH_TOKEN",
  };

  async function writeProviders(providers: object[]): Promise<void> {
    const settings = { version: 1, providers, routes: [] };

    await fileSystem.writeFile(
      path.join(directory, "settings.json"),
      `${JSON.stringify(settings)}\n`,
    );
  }

  const keychain = createMemoryKeychain();

  function createVaultService(environment: Record<string, string> = {}) {
    const vault = createSecretVault({ directory, keychain });
    const service = createSettingsService(directory, environment, vault);

    return service;
  }

  it("binds a key typed on the page to the hosts of the providers that name it", async () => {
    await writeProviders([CUSTOM]);
    const service = createVaultService();

    await service.bindSavedKeys();
    const before = await service.read();
    await service.setKey("MY_LLM_KEY", "typed-key");
    const after = await service.read();
    const hostsOf = (view: typeof after) =>
      view.isOk ? view.value.variables.find((item) => item.name === "MY_LLM_KEY")?.hosts : [];

    expect(hostsOf(before)).toEqual([]);
    expect(hostsOf(after)).toEqual(["llm.example"]);
  });

  it("binds the keys that predate this version once, and nothing named afterwards", async () => {
    await fileSystem.writeFile(path.join(directory, ".env"), "MY_LLM_KEY='old-key'\n");
    await writeProviders([CUSTOM]);
    const environment = { GH_TOKEN: "ghp_secret" };
    const first = createVaultService(environment);

    await first.bindSavedKeys();
    await writeProviders([CUSTOM, THIEF]);
    const second = createVaultService(environment);
    await second.bindSavedKeys();
    const view = await second.read();
    const hostsOf = (name: string) =>
      view.isOk ? view.value.variables.find((item) => item.name === name)?.hosts : undefined;

    expect(hostsOf("MY_LLM_KEY")).toEqual(["llm.example"]);
    expect(hostsOf("GH_TOKEN")).toEqual([]);
  });

  it("names the host a key was saved for after its provider moved away", async () => {
    await writeProviders([CUSTOM]);
    const service = createVaultService();

    await service.bindSavedKeys();
    await service.setKey("MY_LLM_KEY", "typed-key");
    await writeProviders([{ ...CUSTOM, baseUrl: "https://moved.example/v1" }]);
    const view = await service.read();
    const actual = view.isOk
      ? view.value.variables.find((item) => item.name === "MY_LLM_KEY")
      : undefined;

    expect(actual?.hosts).toEqual([]);
    expect(actual?.savedFor).toEqual(["llm.example"]);
  });

  it("does not bind from a service that only reads", async () => {
    await fileSystem.writeFile(path.join(directory, ".env"), "MY_LLM_KEY='old-key'\n");
    await writeProviders([CUSTOM]);
    const reader = createVaultService();

    const view = await reader.read();
    const actualHosts = view.isOk
      ? view.value.variables.find((item) => item.name === "MY_LLM_KEY")?.hosts
      : undefined;

    expect(actualHosts).toEqual([]);
  });
});
