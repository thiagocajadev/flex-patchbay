import { readdirSync } from "node:fs";
import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildProviderRegistry } from "./provider.registry.ts";
import { SETTINGS_FILE_NAME, type SettingsFile } from "./settings.contract.ts";
import { createSettingsService } from "./settings.service.ts";

const EXAMPLES_FOLDER = fileURLToPath(new URL("../../examples", import.meta.url));
const EXAMPLE_NAMES = readdirSync(EXAMPLES_FOLDER, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

let settingsDirectory: string;

beforeEach(async () => {
  settingsDirectory = await fileSystem.mkdtemp(path.join(os.tmpdir(), "flex-patchbay-example-"));
});

afterEach(async () => {
  await fileSystem.rm(settingsDirectory, { recursive: true, force: true });
});

async function readExample(name: string): Promise<SettingsFile> {
  const text = await fileSystem.readFile(
    path.join(EXAMPLES_FOLDER, name, SETTINGS_FILE_NAME),
    "utf8",
  );
  const example: SettingsFile = JSON.parse(text);

  return example;
}

async function installExample(name: string): Promise<void> {
  await fileSystem.copyFile(
    path.join(EXAMPLES_FOLDER, name, SETTINGS_FILE_NAME),
    path.join(settingsDirectory, SETTINGS_FILE_NAME),
  );
}

function listUnknownEntries(example: SettingsFile): string[] {
  const registry = buildProviderRegistry(example.providers);

  if (!registry.isOk) {
    const incomplete = [`provider ${registry.error.id} is incomplete`];

    return incomplete;
  }

  const entries = example.routes.flatMap((route) => route.chain);
  const unknownEntries = entries
    .filter(
      (entry) =>
        entry.model !== undefined &&
        !registry.value.get(entry.provider)?.models.includes(entry.model),
    )
    .map((entry) => `${entry.provider}/${entry.model}`);

  return unknownEntries;
}

describe("example settings", () => {
  it("ships the three documented pairings", () => {
    const expectedNames = ["claude-code-nemotron", "codex-mistral", "hermes-claude"];
    const actualNames = [...EXAMPLE_NAMES].sort();

    expect(actualNames).toEqual(expectedNames);
  });

  it.each(EXAMPLE_NAMES)("%s loads through the settings loader", async (name) => {
    await installExample(name);

    const expected = await readExample(name);
    const loaded = await createSettingsService(settingsDirectory, {}).load();
    const actual = loaded.isOk ? loaded.value.settings : loaded.error;

    expect(actual).toEqual(expected);
  });

  it.each(EXAMPLE_NAMES)("%s names only preset providers and their listed models", async (name) => {
    const example = await readExample(name);

    const expectedUnknown: string[] = [];
    const actualUnknown = listUnknownEntries(example);

    expect(actualUnknown).toEqual(expectedUnknown);
  });

  it.each(EXAMPLE_NAMES)("%s ends every chain on a free provider", async (name) => {
    const example = await readExample(name);
    const registry = buildProviderRegistry(example.providers);

    const expectedPaidEnds: string[] = [];
    const actualPaidEnds = example.routes
      .filter((route) => {
        const lastProvider = route.chain.at(-1)?.provider ?? "";
        const isPaidEnd = !registry.isOk || registry.value.get(lastProvider)?.tier !== "free";

        return isPaidEnd;
      })
      .map((route) => route.model);

    expect(actualPaidEnds).toEqual(expectedPaidEnds);
  });

  it.each(EXAMPLE_NAMES)(
    "%s opts in to every paid provider it routes to, under a cap",
    async (name) => {
      const example = await readExample(name);
      const registry = buildProviderRegistry(example.providers);
      const providerIds = new Set(
        example.routes.flatMap((route) => route.chain.map((entry) => entry.provider)),
      );

      const expectedBlocked: string[] = [];
      const actualBlocked = [...providerIds].filter((id) => {
        const provider = registry.isOk ? registry.value.get(id) : undefined;

        const isBlocked =
          provider?.tier === "paid" &&
          (!provider.allowPaid || provider.dailyRequestCap === undefined);

        return isBlocked;
      });

      expect(actualBlocked).toEqual(expectedBlocked);
    },
  );
});
