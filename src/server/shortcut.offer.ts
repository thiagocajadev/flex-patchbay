import fileSystem from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./file.write.ts";
import { parseJson, readString } from "./json.read.ts";
import type { SettingsResult } from "./settings.contract.ts";

type ShortcutOffer = "open" | "answered";

type ShortcutOfferStore = {
  read: () => Promise<ShortcutOffer>;
  answer: () => Promise<SettingsResult<undefined>>;
};

// why: a page choice, not a secret, so it lives beside settings.json in plain JSON, per user (SPEC 2)
const CHOICES_FILE = "choices.json";
const OFFER_KEY = "shortcutOffer";

// why: the page offers the shortcuts once; an answer from the banner, the Status switch or the CLI ends the offer for good
function createShortcutOfferStore(directory: string): ShortcutOfferStore {
  const file = path.join(directory, CHOICES_FILE);

  const read = async (): Promise<ShortcutOffer> => {
    const choices = await readChoices(file);
    const offer: ShortcutOffer =
      readString(choices, [OFFER_KEY]) === "answered" ? "answered" : "open";

    return offer;
  };

  const answer = async (): Promise<SettingsResult<undefined>> => {
    const choices = await readChoices(file);
    const kept = typeof choices === "object" && choices !== null ? choices : {};
    const updated = { ...kept, [OFFER_KEY]: "answered" };
    const written = await writeAtomic(file, `${JSON.stringify(updated, null, 2)}\n`);

    return written;
  };

  const store: ShortcutOfferStore = { read, answer };

  return store;
}

async function readChoices(file: string): Promise<unknown> {
  const text = await fileSystem.readFile(file, "utf8").catch(() => "");
  const choices = parseJson(text);

  return choices;
}

export type { ShortcutOffer, ShortcutOfferStore };
export { createShortcutOfferStore };
