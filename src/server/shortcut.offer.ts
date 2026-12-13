import { createChoicesStore } from "./choices.store.ts";
import type { SettingsResult } from "./settings.contract.ts";

type ShortcutOffer = "open" | "answered";

type ShortcutOfferStore = {
  read: () => Promise<ShortcutOffer>;
  answer: () => Promise<SettingsResult<undefined>>;
};

const OFFER_KEY = "shortcutOffer";

// why: the page offers the shortcuts once; an answer from the banner, the Status switch or the CLI ends the offer for good
function createShortcutOfferStore(directory: string): ShortcutOfferStore {
  const choices = createChoicesStore(directory);

  const read = async (): Promise<ShortcutOffer> => {
    const stored = await choices.read();
    const offer: ShortcutOffer = stored[OFFER_KEY] === "answered" ? "answered" : "open";

    return offer;
  };

  const answer = () => choices.change((stored) => ({ ...stored, [OFFER_KEY]: "answered" }));
  const store: ShortcutOfferStore = { read, answer };

  return store;
}

export type { ShortcutOffer, ShortcutOfferStore };
export { createShortcutOfferStore };
