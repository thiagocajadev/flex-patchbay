import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { releaseRestsOnSave } from "./cooldown.release.ts";
import { type ChainEntry, createCooldownTracker } from "./fallback.policy.ts";
import { createSettingsService } from "./settings.service.ts";
import { TEST_KEY } from "./upstream.fixtures.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const ZAI: ChainEntry = { provider: "zai", model: "glm-4.7-flash" };
const MISTRAL: ChainEntry = { provider: "mistral", model: "mistral-small-latest" };
const AZURE: ChainEntry = { provider: "azure-openai", model: "gpt-6.2-sol" };
const FIVE_MINUTES_MS = 300_000;

let directory: string;

beforeEach(async () => {
  directory = await fileSystem.mkdtemp(path.join(os.tmpdir(), "flex-patchbay-release-"));
});

afterEach(async () => {
  const target = await fileSystem.realpath(directory);
  const allowed = await fileSystem.realpath(os.tmpdir());

  if (!target.startsWith(`${allowed}${path.sep}`)) {
    throw new Error("test cleanup escaped the temporary directory");
  }

  await fileSystem.rm(target, { recursive: true, force: true });
});

function createResting() {
  const cooldowns = createCooldownTracker(() => NOW);
  const settings = releaseRestsOnSave(createSettingsService(directory, {}), cooldowns);

  for (const entry of [ZAI, MISTRAL, AZURE]) {
    cooldowns.coolDown(entry, { scope: "provider", durationMs: FIVE_MINUTES_MS });
  }

  const resting = { cooldowns, settings };

  return resting;
}

function listRestingProviders(cooldowns: ReturnType<typeof createCooldownTracker>): string[] {
  const providers = cooldowns
    .list()
    .map((cooldown) => cooldown.provider)
    .sort();

  return providers;
}

describe("releaseRestsOnSave", () => {
  it("ends the rests of the provider whose key was saved, and only those", async () => {
    const { cooldowns, settings } = createResting();

    const saved = await settings.setKey("ZAI_API_KEY", TEST_KEY);

    const expected = ["azure-openai", "mistral"];
    const actual = listRestingProviders(cooldowns);

    expect(saved.isOk).toBe(true);
    expect(actual).toEqual(expected);
  });

  it("ends the rests of a provider that reads the variable inside its base URL", async () => {
    const { cooldowns, settings } = createResting();

    await settings.setKey("AZURE_OPENAI_RESOURCE", "my-resource");

    const expected = ["mistral", "zai"];
    const actual = listRestingProviders(cooldowns);

    expect(actual).toEqual(expected);
  });

  it("ends the rests of the provider whose key was removed", async () => {
    const { cooldowns, settings } = createResting();

    await fileSystem.writeFile(path.join(directory, ".env"), `MISTRAL_API_KEY=${TEST_KEY}\n`);
    const removed = await settings.removeKey("MISTRAL_API_KEY");

    const expected = ["azure-openai", "zai"];
    const actual = listRestingProviders(cooldowns);

    expect(removed.isOk).toBe(true);
    expect(actual).toEqual(expected);
  });

  it("ends the rests of the providers whose settings changed or were removed", async () => {
    const { cooldowns, settings } = createResting();

    await settings.saveProviders([
      { id: "zai", label: "Z.ai" },
      { id: "mistral", label: "Mistral" },
    ]);
    cooldowns.coolDown(ZAI, { scope: "provider", durationMs: FIVE_MINUTES_MS });
    cooldowns.coolDown(MISTRAL, { scope: "provider", durationMs: FIVE_MINUTES_MS });
    cooldowns.coolDown(AZURE, { scope: "provider", durationMs: FIVE_MINUTES_MS });

    const saved = await settings.saveProviders([{ id: "zai", label: "Z.ai" }]);

    const expected = ["azure-openai", "zai"];
    const actual = listRestingProviders(cooldowns);

    expect(saved.isOk).toBe(true);
    expect(actual).toEqual(expected);
  });

  it("ends no rest when the save is refused", async () => {
    const { cooldowns, settings } = createResting();

    const saved = await settings.saveProviders([{ id: "zai", baseUrl: "not a url" }]);

    const expectedCount = 3;
    const actualCount = cooldowns.list().length;

    expect(saved.isOk).toBe(false);
    expect(actualCount).toBe(expectedCount);
  });

  it("ends no rest when only the routes are saved", async () => {
    const { cooldowns, settings } = createResting();

    const saved = await settings.saveRoutes([{ model: "*", chain: [{ provider: "zai" }] }]);

    const expectedCount = 3;
    const actualCount = cooldowns.list().length;

    expect(saved.isOk).toBe(true);
    expect(actualCount).toBe(expectedCount);
  });
});
