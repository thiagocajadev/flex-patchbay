import { checkProviders, type ProviderCheck } from "../src/server/provider.check.ts";
import { buildProviderRegistry, type ProviderRegistry } from "../src/server/provider.registry.ts";
import { maskSecret } from "../src/server/secret.redact.ts";
import { formatSettingsError } from "../src/server/settings.contract.ts";
import { currentSettingsHost, resolveSettingsDir } from "../src/server/settings.resolve.ts";
import { createSettingsService } from "../src/server/settings.service.ts";

const CHECK_TIMEOUT_MS = 20_000;

async function main(): Promise<void> {
  const directory = resolveSettingsDir(currentSettingsHost());

  if (!directory.isOk) {
    console.error(formatSettingsError(directory.error));
    process.exitCode = 1;

    return;
  }

  const loaded = await createSettingsService(directory.value).load();

  if (!loaded.isOk) {
    console.error(formatSettingsError(loaded.error));
    process.exitCode = 1;

    return;
  }

  const registry = buildProviderRegistry(loaded.value.settings.providers);

  if (!registry.isOk) {
    console.error(`provider ${registry.error.id} is missing ${registry.error.missing.join(", ")}`);
    process.exitCode = 1;

    return;
  }

  const checks = await checkProviders(registry.value, loaded.value.keys, {
    transport: { fetch },
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  });

  console.log(`Settings: ${loaded.value.directory}`);
  console.log(formatReport(checks, registry.value, loaded.value.keys.values));
}

function formatReport(
  checks: readonly ProviderCheck[],
  registry: ProviderRegistry,
  keys: Readonly<Record<string, string>>,
): string {
  const lines = checks.map((check) => {
    const keyVariable = registry.get(check.provider)?.keyVariable ?? "";
    const keyValue = keys[keyVariable];
    const shownKey = keyValue === undefined || keyValue === "" ? "" : ` ${maskSecret(keyValue)}`;
    const models = check.models.map((model) => `    ${model.status.padEnd(8)} ${model.id}`);
    const detail = check.detail === undefined ? [] : [`    ${check.detail}`];
    const block = [`${check.provider}: key ${check.key}${shownKey}`, ...detail, ...models];

    return block.join("\n");
  });
  const report = lines.join("\n\n");

  return report;
}

await main();
