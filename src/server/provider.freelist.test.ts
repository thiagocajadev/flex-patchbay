import { describe, expect, it } from "vitest";
import { mergeFreeModels, readFreeToolModels } from "./provider.freelist.ts";
import { PROVIDER_PRESETS } from "./provider.registry.ts";

const OPENROUTER_PRESET_MODELS =
  PROVIDER_PRESETS.find((preset) => preset.id === "openrouter")?.models ?? [];

function listed(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const entry = {
    id,
    context_length: 131_072,
    pricing: { prompt: "0", completion: "0" },
    supported_parameters: ["tools", "tool_choice", "max_tokens"],
    ...overrides,
  };

  return entry;
}

describe("readFreeToolModels", () => {
  it("keeps free models that call tools, and leaves out paid, toolless and known failing ones", () => {
    const entries = [
      listed("qwen/qwen4-coder:free", { context_length: 262_144 }),
      listed("moonshotai/kimi-k3:free"),
      listed("openai/gpt-6.2-sol", { pricing: { prompt: "0.000002", completion: "0.00001" } }),
      listed("meta/llama-5-8b:free", { supported_parameters: ["max_tokens"] }),
      listed("vendor/priced:free", { pricing: { prompt: "0.0000001", completion: "0" } }),
      listed("google/gemma-4-31b-it:free"),
      { id: 42 },
    ];

    const expected = [
      { id: "qwen/qwen4-coder:free", contextLength: 262_144 },
      { id: "moonshotai/kimi-k3:free", contextLength: 131_072 },
    ];
    const actual = readFreeToolModels(entries);

    expect(actual).toEqual(expected);
  });
});

describe("mergeFreeModels", () => {
  it("keeps our order, drops a free id no longer listed, keeps paid ids, and adds new ones by context", () => {
    const current = ["nvidia/ultra:free", "gone/model:free", "openai/gpt-6.2-sol"];
    const free = [
      { id: "small/model:free", contextLength: 32_768 },
      { id: "nvidia/ultra:free", contextLength: 262_144 },
      { id: "large/model:free", contextLength: 1_000_000 },
    ];

    const expected = [
      "nvidia/ultra:free",
      "openai/gpt-6.2-sol",
      "large/model:free",
      "small/model:free",
    ];
    const actual = mergeFreeModels(current, free);

    expect(actual).toEqual(expected);
  });

  it("keeps the preset's three Nemotron first when a free model with a longer context appears", () => {
    const free = [
      { id: "nvidia/nemotron-3.5-lightning:free", contextLength: 1_000_000 },
      { id: "nvidia/nemotron-3-ultra-550b-a55b:free", contextLength: 1_000_000 },
      { id: "nvidia/nemotron-3.5-super-vl:free", contextLength: 1_000_000 },
      { id: "vendor/huge-context:free", contextLength: 2_000_000 },
    ];

    const expected = [...OPENROUTER_PRESET_MODELS, "vendor/huge-context:free"];
    const actual = mergeFreeModels(OPENROUTER_PRESET_MODELS, free);

    expect(actual).toEqual(expected);
  });

  it("leaves a list the user saved in their own order, so the new preset order does not rewrite it", () => {
    const saved = ["nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nemotron-3.5-super-vl:free"];
    const free = [
      { id: "nvidia/nemotron-3.5-super-vl:free", contextLength: 1_000_000 },
      { id: "nvidia/nemotron-3-ultra-550b-a55b:free", contextLength: 1_000_000 },
    ];

    const expected = saved;
    const actual = mergeFreeModels(saved, free);

    expect(actual).toEqual(expected);
  });
});
