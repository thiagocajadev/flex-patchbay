import { readPath } from "./json.read.ts";
import type { ProviderSetting } from "./provider.registry.ts";
import type { SettingsResult } from "./settings.contract.ts";
import type { SettingsService } from "./settings.service.ts";

type FreeModel = { id: string; contextLength: number };

type FreeListUpdate = { providerId: string; models: string[] };

const FREE_SUFFIX = ":free";
const TOOLS_PARAMETER = "tools";
const ZERO_PRICE = 0;
// why: measured on 2026-11-27, it answered 429 on every try from a pool shared upstream, so a list read later must not bring it back (docs/wire-contracts.md, "Free models measured")
const FAILING_FREE_MODELS: ReadonlySet<string> = new Set(["google/gemma-4-31b-it:free"]);

// why: OpenRouter's list names a free variant by the :free suffix and a zero price, and tool support in supported_parameters; an agent needs tools (openrouter.ai/docs/api/api-reference/models/get-models)
function readFreeToolModels(entries: readonly unknown[]): FreeModel[] {
  const free = entries.flatMap((entry) => {
    const id = readPath(entry, ["id"]);
    const parameters = readPath(entry, ["supported_parameters"]);
    const contextLength = readPath(entry, ["context_length"]);
    const isFreeToolModel =
      typeof id === "string" &&
      id.endsWith(FREE_SUFFIX) &&
      !FAILING_FREE_MODELS.has(id) &&
      isZeroPrice(readPath(entry, ["pricing", "prompt"])) &&
      isZeroPrice(readPath(entry, ["pricing", "completion"])) &&
      Array.isArray(parameters) &&
      parameters.includes(TOOLS_PARAMETER);
    const model: FreeModel[] = isFreeToolModel
      ? [{ id, contextLength: typeof contextLength === "number" ? contextLength : 0 }]
      : [];

    return model;
  });

  return free;
}

function isZeroPrice(price: unknown): boolean {
  const isZero =
    (typeof price === "string" || typeof price === "number") && Number(price) === ZERO_PRICE;

  return isZero;
}

// why: the order stays ours, since a list does not say which model is best; a :free id no longer listed is gone, and a new one joins at the end, longest context first
function mergeFreeModels(current: readonly string[], free: readonly FreeModel[]): string[] {
  const freeIds = new Set(free.map((model) => model.id));
  const kept = current.filter((id) => !id.endsWith(FREE_SUFFIX) || freeIds.has(id));
  const added = [...free]
    .filter((model) => !current.includes(model.id))
    .sort((first, second) => second.contextLength - first.contextLength)
    .map((model) => model.id);
  const merged = [...kept, ...added];

  return merged;
}

// why: the models are saved from the settings as they are at the time of the save, so a change made while the list was read survives (Ollama review, 2026-11-27)
async function saveFreeModels(
  settings: SettingsService,
  update: FreeListUpdate,
): Promise<SettingsResult<undefined>> {
  const current = await settings.load();

  if (!current.isOk) {
    return current;
  }

  const providers = current.value.settings.providers;
  const isListed = providers.some((setting) => setting.id === update.providerId);
  const next: ProviderSetting[] = isListed
    ? providers.map((setting) =>
        setting.id === update.providerId ? { ...setting, models: update.models } : setting,
      )
    : [...providers, { id: update.providerId, models: update.models }];
  const saved = await settings.saveProviders(next);
  const answer: SettingsResult<undefined> = saved.isOk ? { isOk: true, value: undefined } : saved;

  return answer;
}

export type { FreeListUpdate };
export { mergeFreeModels, readFreeToolModels, saveFreeModels };
