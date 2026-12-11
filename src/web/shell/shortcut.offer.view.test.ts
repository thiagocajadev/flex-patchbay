import { describe, expect, it } from "vitest";
import type { ServerFacts } from "@/api/api.contract.ts";
import {
  describeOfferPlace,
  isInstalledWindow,
  shouldOfferShortcuts,
} from "./shortcut.offer.view.ts";

const FACTS: ServerFacts = {
  version: "0.17.0",
  address: "http://127.0.0.1:4180",
  settingsDirectory: "C:\\Users\\dev\\AppData\\Roaming\\flex-patchbay",
};
const NOT_GLOBAL = {
  state: "unavailable",
  reason: "flex-patchbay is not installed globally",
  installCommand: "npm i -g flex-patchbay",
} as const;

describe("shouldOfferShortcuts", () => {
  it("offers once, on a global install whose shortcut is off", () => {
    const cases: (ServerFacts | undefined)[] = [
      { ...FACTS, shortcut: { state: "off" }, shortcutOffer: "open" },
      { ...FACTS, shortcut: { state: "off" }, shortcutOffer: "answered" },
      { ...FACTS, shortcut: { state: "on" }, shortcutOffer: "open" },
      { ...FACTS, shortcut: NOT_GLOBAL, shortcutOffer: "open" },
      { ...FACTS, shortcut: { state: "off" } },
      undefined,
    ];

    const actual = cases.map(shouldOfferShortcuts);

    expect(actual).toEqual([true, false, false, false, false, false]);
  });
});

describe("describeOfferPlace", () => {
  it("names the places of each desktop", () => {
    const agents = [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) Safari/605.1.15",
      "Mozilla/5.0 (X11; Linux x86_64) Firefox/133.0",
      "Mozilla/5.0 (PlayStation 5)",
    ];

    const actual = agents.map(describeOfferPlace);

    expect(actual).toEqual([
      "offer.detailWindows",
      "offer.detailMac",
      "offer.detailLinux",
      "offer.detailOther",
    ]);
  });
});

describe("isInstalledWindow", () => {
  it("is true only in standalone display mode", () => {
    const actualInstalled = isInstalledWindow((query) => query === "(display-mode: standalone)");
    const actualTab = isInstalledWindow(() => false);

    expect(actualInstalled).toBe(true);
    expect(actualTab).toBe(false);
  });
});
