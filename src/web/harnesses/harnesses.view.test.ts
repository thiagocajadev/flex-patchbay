import { describe, expect, it } from "vitest";
import type { HarnessView } from "@/api/api.contract.ts";
import { chooseInitialModel, listModelChoices, maskToken } from "./harnesses.view.ts";

const VIEW: HarnessView = {
  id: "codex",
  name: "Codex CLI",
  files: [],
  state: "not-connected",
  needsModel: true,
};

describe("harness model choices", () => {
  it("offers exact route names, leaves out patterns and adds auto for the catch-all", () => {
    const routes = [
      { model: "fast", chain: [] },
      { model: "claude-*", chain: [] },
      { model: "*", chain: [] },
      { model: "smart", chain: [] },
    ];

    const expected = ["fast", "smart", "auto"];
    const actual = listModelChoices(routes);

    expect(actual).toEqual(expected);
  });

  it("offers no auto without a catch-all route", () => {
    const routes = [{ model: "claude-*", chain: [] }];

    const expected: string[] = [];
    const actual = listModelChoices(routes);

    expect(actual).toEqual(expected);
  });

  it("starts on the connected model, else the first route when a model is required", () => {
    const choices = ["fast", "smart"];

    const expectedConnected = "smart";
    const expectedRequired = "fast";
    const expectedOptional = "";
    const actualConnected = chooseInitialModel({ ...VIEW, model: "smart" }, choices);
    const actualRequired = chooseInitialModel(VIEW, choices);
    const actualOptional = chooseInitialModel({ ...VIEW, needsModel: false }, choices);

    expect(actualConnected).toBe(expectedConnected);
    expect(actualRequired).toBe(expectedRequired);
    expect(actualOptional).toBe(expectedOptional);
  });
});

describe("maskToken", () => {
  it("keeps only the last four characters", () => {
    const actual = maskToken("abcdefghijklmnop");

    expect(actual).toBe("••••mnop");
  });
});
