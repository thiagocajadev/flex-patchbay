import { describe, expect, it } from "vitest";
import type { ServerFacts, UpdateFacts } from "@/api/api.contract.ts";
import { shouldOfferAutomaticUpdates } from "./update.offer.view.ts";

const UPDATE: UpdateFacts = {
  current: "0.18.0",
  soakHours: 72,
  state: "current",
  isAutomatic: false,
  isCheckOn: true,
  offer: "open",
};
const FACTS: ServerFacts = {
  version: "0.18.0",
  address: "http://127.0.0.1:4180",
  settingsDirectory: "C:\\Users\\dev\\AppData\\Roaming\\flex-patchbay",
  shortcut: { state: "on" },
  shortcutOffer: "answered",
  update: UPDATE,
};

describe("shouldOfferAutomaticUpdates", () => {
  it.each([
    ["an open offer on an install that updates itself", FACTS, true],
    ["an answered offer", { ...FACTS, update: { ...UPDATE, offer: "answered" as const } }, false],
    ["automatic updates already on", { ...FACTS, update: { ...UPDATE, isAutomatic: true } }, false],
    [
      "an install that does not update itself",
      { ...FACTS, update: { ...UPDATE, state: "unavailable" as const, reason: "linked" as const } },
      false,
    ],
    [
      "the shortcut offer still on screen",
      { ...FACTS, shortcut: { state: "off" as const }, shortcutOffer: "open" as const },
      false,
    ],
    ["a proxy before the update feature", { ...FACTS, update: undefined }, false],
    ["no facts yet", undefined, false],
  ])("decides %s", (_label, facts, expected) => {
    const actual = shouldOfferAutomaticUpdates(facts);

    expect(actual).toBe(expected);
  });
});
