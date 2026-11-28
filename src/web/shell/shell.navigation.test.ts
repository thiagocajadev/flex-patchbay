import { describe, expect, it } from "vitest";
import { readScreen, SCREENS } from "./shell.navigation.ts";

describe("readScreen", () => {
  it("opens the About screen from its hash", () => {
    const expectedScreen = "about";

    const actualScreen = readScreen("#/about");

    expect(actualScreen).toBe(expectedScreen);
  });

  it("falls back to Providers for an unknown hash", () => {
    const expectedScreen = "providers";

    const actualScreen = readScreen("#/unknown");

    expect(actualScreen).toBe(expectedScreen);
  });

  it("falls back to Providers for an empty hash", () => {
    const expectedScreen = "providers";

    const actualScreen = readScreen("");

    expect(actualScreen).toBe(expectedScreen);
  });
});

describe("SCREENS", () => {
  it("places About alone at the menu footer", () => {
    const expectedFooter = ["about"];

    const actualFooter = SCREENS.filter((link) => link.placement === "footer").map(
      (link) => link.id,
    );

    expect(actualFooter).toEqual(expectedFooter);
  });
});
