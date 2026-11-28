import { describe, expect, it } from "vitest";
import { groupProviderRows, listFilterOptions } from "./providers.filter.ts";
import type { ProviderRowView } from "./providers.view.ts";

function row(label: string, isPaid: boolean): ProviderRowView {
  const view: ProviderRowView = {
    id: label.toLowerCase(),
    label,
    tierLabel: isPaid ? "providers.tierPaid" : "providers.tierFree",
    protocolLabel: "providers.protocolOpenAi",
    modelCount: 1,
    variables: [],
    isReady: false,
    isLocal: false,
    isEnabled: false,
    isCustom: false,
    isPaid,
    allowPaid: false,
    dailyRequestCap: undefined,
  };

  return view;
}

const ROWS = [
  row("OpenRouter", false),
  row("Anthropic", true),
  row("Z.ai", false),
  row("cerebras", true),
];

describe("groupProviderRows", () => {
  it("lists free providers first and paid ones below, each in alphabetical order", () => {
    const expected = [
      { key: "free", labels: ["OpenRouter", "Z.ai"] },
      { key: "paid", labels: ["Anthropic", "cerebras"] },
    ];

    const actual = groupProviderRows(ROWS, "all").map((group) => ({
      key: group.key,
      labels: group.rows.map((view) => view.label),
    }));

    expect(actual).toEqual(expected);
  });

  it("shows only the chosen tier", () => {
    const expectedKeys = ["paid"];

    const actualKeys = groupProviderRows(ROWS, "paid").map((group) => group.key);

    expect(actualKeys).toEqual(expectedKeys);
  });
});

describe("listFilterOptions", () => {
  it("counts each filter", () => {
    const expected = [
      ["free", 2],
      ["paid", 2],
      ["all", 4],
    ];

    const actual = listFilterOptions(ROWS).map((option) => [option.filter, option.count]);

    expect(actual).toEqual(expected);
  });
});
