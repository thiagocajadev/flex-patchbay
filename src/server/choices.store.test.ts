import fileSystem from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHOICES_FILE, createChoicesStore } from "./choices.store.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import { createShortcutOfferStore } from "./shortcut.offer.ts";
import { createUpdateChoicesStore } from "./update.choices.ts";

let folder = "";

beforeEach(async () => {
  folder = await createScratchFolder("choices");
});

afterEach(async () => {
  await removeScratchFolder(folder);
});

describe("choices store", () => {
  it("reads an empty set when choices.json is missing or not JSON", async () => {
    const store = createChoicesStore(folder);

    const actualMissing = await store.read();
    await fileSystem.writeFile(path.join(folder, CHOICES_FILE), "not json");
    const actualBroken = await store.read();

    expect(actualMissing).toEqual({});
    expect(actualBroken).toEqual({});
  });

  it("keeps every key when two stores write at the same moment", async () => {
    const shortcut = createShortcutOfferStore(folder);
    const updates = createUpdateChoicesStore(folder, {});

    await Promise.all([shortcut.answer(), updates.save({ automatic: true })]);
    const actual = await createChoicesStore(folder).read();

    const expected = {
      shortcutOffer: "answered",
      updateOffer: "answered",
      updates: { automatic: true },
    };

    expect(actual).toEqual(expected);
  });
});

describe("update choices", () => {
  it("starts with automatic updates off, the check on and the offer open", async () => {
    const store = createUpdateChoicesStore(folder, {});

    const actual = await store.read();

    const expected = {
      offer: "open",
      isAutomatic: false,
      isCheckOn: true,
      isCheckSetByEnvironment: false,
    };

    expect(actual).toEqual(expected);
  });

  it("saves one switch without touching the other, and ends the offer", async () => {
    const store = createUpdateChoicesStore(folder, {});

    await store.save({ automatic: true });
    await store.save({ check: false });
    const actual = await store.read();

    const expected = {
      offer: "answered",
      isAutomatic: true,
      isCheckOn: false,
      isCheckSetByEnvironment: false,
    };

    expect(actual).toEqual(expected);
  });

  it("turns the check off from the environment, whatever the page saved", async () => {
    const store = createUpdateChoicesStore(folder, { FLEX_PATCHBAY_UPDATE_CHECK: "OFF" });

    await store.save({ check: true });
    const actual = await store.read();

    expect(actual.isCheckOn).toBe(false);
    expect(actual.isCheckSetByEnvironment).toBe(true);
  });

  it("answers the offer and keeps the shortcut offer as it was", async () => {
    const store = createUpdateChoicesStore(folder, {});

    await store.answerOffer();
    const actualUpdate = await store.read();
    const actualShortcut = await createShortcutOfferStore(folder).read();

    expect(actualUpdate.offer).toBe("answered");
    expect(actualShortcut).toBe("open");
  });
});
