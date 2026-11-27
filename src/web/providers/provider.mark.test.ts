import { describe, expect, it } from "vitest";
import { deriveProviderMark } from "./provider.mark.ts";

describe("deriveProviderMark", () => {
  it("gives each preset its own letters", () => {
    const expected = { initials: "NV", hue: 140 };

    const actual = deriveProviderMark("nvidia-nim", "NVIDIA NIM");

    expect(actual).toEqual(expected);
  });

  it.each([
    ["my-gateway", "My Gateway", "MG"],
    ["localai", "localai", "LO"],
    ["x", "", "X"],
  ])("derives letters for a custom provider %s", (id, label, expectedInitials) => {
    const actual = deriveProviderMark(id, label);

    expect(actual.initials).toBe(expectedInitials);
  });

  it("keeps the same hue for the same custom id", () => {
    const expected = deriveProviderMark("my-gateway", "My Gateway").hue;

    const actual = deriveProviderMark("my-gateway", "Renamed").hue;

    expect(actual).toBe(expected);
  });
});
