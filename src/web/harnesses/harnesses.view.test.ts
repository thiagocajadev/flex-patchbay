import { describe, expect, it } from "vitest";
import type { HarnessView, OfferedModel } from "@/api/api.contract.ts";
import {
  chooseInitialModel,
  groupModelChoices,
  isHarnessOpenAtStart,
  maskToken,
} from "./harnesses.view.ts";

const VIEW: HarnessView = {
  id: "codex",
  name: "Codex CLI",
  files: [],
  state: "not-connected",
  needsModel: true,
  storage: "file",
};

function offered(id: string, kind: OfferedModel["kind"]): OfferedModel {
  const model: OfferedModel = { id, label: id, description: "", kind };

  return model;
}

describe("harness model choices", () => {
  it("puts routes and auto under Routes, then free models under their own heading", () => {
    const models = [
      offered("fast", "route"),
      offered("auto", "auto"),
      offered("zai/glm-4.5-flash", "free"),
    ];

    const expected = [
      { labelKey: "harnesses.modelRoutes", ids: ["fast", "auto"] },
      { labelKey: "harnesses.modelFree", ids: ["zai/glm-4.5-flash"] },
    ];
    const actual = groupModelChoices(models).map((group) => ({
      labelKey: group.labelKey,
      ids: group.models.map((model) => model.id),
    }));

    expect(actual).toEqual(expected);
  });

  it("puts paid models under their own heading, in the order the server offers them", () => {
    const models = [
      offered("auto", "auto"),
      offered("openai/gpt-6.2-sol", "paid"),
      offered("zai/glm-4.5-flash", "free"),
    ];

    const expected = [
      { labelKey: "harnesses.modelRoutes", ids: ["auto"] },
      { labelKey: "harnesses.modelPaid", ids: ["openai/gpt-6.2-sol"] },
      { labelKey: "harnesses.modelFree", ids: ["zai/glm-4.5-flash"] },
    ];
    const actual = groupModelChoices(models).map((group) => ({
      labelKey: group.labelKey,
      ids: group.models.map((model) => model.id),
    }));

    expect(actual).toEqual(expected);
  });

  it("leaves out a heading with no model", () => {
    const models = [offered("zai/glm-4.5-flash", "free")];

    const expectedKeys = ["harnesses.modelFree"];
    const actualKeys = groupModelChoices(models).map((group) => group.labelKey);

    expect(actualKeys).toEqual(expectedKeys);
  });

  it("starts on the connected model, else the first offered one when a model is required", () => {
    const choices = [offered("fast", "route"), offered("smart", "route")];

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

describe("isHarnessOpenAtStart", () => {
  it("opens a harness that needs attention and folds the rest", () => {
    const actualFolded = (["connected", "not-connected"] as const).map((state) =>
      isHarnessOpenAtStart({ ...VIEW, state }),
    );
    const actualOpen = (
      ["outdated-token", "outdated-setup", "other-address", "unreadable"] as const
    ).map((state) => isHarnessOpenAtStart({ ...VIEW, state }));
    const actualWithDetail = isHarnessOpenAtStart({ ...VIEW, detail: "the file is not JSON" });

    expect(actualFolded).toEqual([false, false]);
    expect(actualOpen).toEqual([true, true, true, true]);
    expect(actualWithDetail).toBe(true);
  });
});
