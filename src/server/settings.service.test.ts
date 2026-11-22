import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
    await fileSystem.writeFile(file, "GROQ_API_KEY='old'\nMISTRAL_API_KEY='keep'\n");
    const store = createKeyStore(directory, {});

    await store.set("GROQ_API_KEY", "back\\nslash");
    const actualText = await fileSystem.readFile(file, "utf8");
    const actualKey = await store.find("GROQ_API_KEY");
    const expectedText = "GROQ_API_KEY='back\\nslash'\nMISTRAL_API_KEY='keep'\n";

    expect(actualText).toBe(expectedText);
    expect(actualKey).toEqual({ isOk: true, value: { value: "back\\nslash", source: "env-file" } });
  });

  it("ends a multiline value where the parser ends it, not at a quote inside it", async () => {
    const file = path.join(directory, ".env");
    await fileSystem.writeFile(
      file,
      "GROQ_API_KEY='first\nit's inside\nlast'\nMISTRAL_API_KEY='keep'\n",
    );
    const store = createKeyStore(directory, {});

    const removed = await store.remove("GROQ_API_KEY");
    const actualText = await fileSystem.readFile(file, "utf8");
    const expectedText = "MISTRAL_API_KEY='keep'\n";

    expect(removed.isOk).toBe(true);
    expect(actualText).toBe(expectedText);
  });

  it("replaces one key without changing unrelated values or comments", async () => {
    const file = path.join(directory, ".env");
    await fileSystem.writeFile(
      file,
      "# provider keys\nGROQ_API_KEY='old'\nMISTRAL_API_KEY='keep'\n",
    );
    const store = createKeyStore(directory, {});

    const saved = await store.set("GROQ_API_KEY", 'new"key');
    const actualText = await fileSystem.readFile(file, "utf8");
    const actualKey = await store.find("GROQ_API_KEY");

    expect(saved.isOk).toBe(true);
    expect(actualText).toContain("# provider keys");
    expect(actualText).toContain("MISTRAL_API_KEY='keep'");
    expect(actualKey).toEqual({ isOk: true, value: { value: 'new"key', source: "env-file" } });
  });

  it("removes a multiline key and retains later assignments", async () => {
    const file = path.join(directory, ".env");
    await fileSystem.writeFile(file, "GROQ_API_KEY='first\nsecond'\nMISTRAL_API_KEY='keep'\n");
    const store = createKeyStore(directory, {});

    const removed = await store.remove("GROQ_API_KEY");
    const actualText = await fileSystem.readFile(file, "utf8");

    expect(removed.isOk).toBe(true);
    expect(actualText).not.toContain("first");
    expect(actualText).toContain("MISTRAL_API_KEY='keep'");
  });

  it("keeps assignment-looking lines inside a quoted key value", async () => {
    const store = createKeyStore(directory, {});
    const secret = "first-line\nINJECTED_KEY=wrong\nlast-line";

    const saved = await store.set("GROQ_API_KEY", secret);
    const actualKey = await store.find("GROQ_API_KEY");
    const actualInjected = await store.find("INJECTED_KEY");

    expect(saved.isOk).toBe(true);
    expect(actualKey).toEqual({ isOk: true, value: { value: secret, source: "env-file" } });
    expect(actualInjected).toEqual({ isOk: true, value: undefined });
  });

  it("does not overwrite a malformed environment file", async () => {
    const file = path.join(directory, ".env");
    const original = "GROQ_API_KEY='unterminated\n";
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
    await fileSystem.writeFile(path.join(directory, ".env"), "GROQ_API_KEY='file-key'\n");
    const service = createSettingsService(directory, { GROQ_API_KEY: "process-key" });

    const loaded = await service.load();
    const shown = await service.read();
    const actualKey = loaded.isOk ? loaded.value.keys.GROQ_API_KEY : undefined;
    const actualView = shown.isOk ? JSON.stringify(shown.value) : "";
    const expectedKey = "process-key";

    expect(actualKey).toBe(expectedKey);
    expect(actualView).not.toContain("file-key");
    expect(actualView).not.toContain("process-key");
    expect(shown).toMatchObject({
      isOk: true,
      value: {
        variables: expect.arrayContaining([
          expect.objectContaining({ name: "GROQ_API_KEY", isSet: true, source: "environment" }),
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
      { model: "invalid name", chain: [{ provider: "groq", model: "openai/gpt-oss-120b" }] },
    ]);
    const actualText = await fileSystem.readFile(file, "utf8");

    expect(actual.isOk).toBe(false);
    expect(actualText).toBe(original);
  });

  it("saves valid routes and providers through the same service", async () => {
    const service = createSettingsService(directory, {});

    const providers = await service.saveProviders([{ id: "groq", label: "Groq override" }]);
    const routes = await service.saveRoutes([
      { model: "*", chain: [{ provider: "groq", model: "openai/gpt-oss-120b" }] },
    ]);
    const loaded = await service.load();

    expect(providers.isOk).toBe(true);
    expect(routes.isOk).toBe(true);
    expect(loaded).toMatchObject({
      isOk: true,
      value: {
        settings: { providers: [{ id: "groq", label: "Groq override" }], routes: [{ model: "*" }] },
      },
    });
  });
});
