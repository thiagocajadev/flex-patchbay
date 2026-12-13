import { createChoicesStore } from "./choices.store.ts";
import { isRecord } from "./inbound.contract.ts";
import type { SettingsResult } from "./settings.contract.ts";

type UpdateOffer = "open" | "answered";

type UpdateChoices = {
  offer: UpdateOffer;
  isAutomatic: boolean;
  isCheckOn: boolean;
  isCheckSetByEnvironment: boolean;
};

type UpdateChoiceChange = { automatic?: boolean; check?: boolean };

type UpdateChoicesStore = {
  read: () => Promise<UpdateChoices>;
  answerOffer: () => Promise<SettingsResult<undefined>>;
  save: (change: UpdateChoiceChange) => Promise<SettingsResult<undefined>>;
};

const OFFER_KEY = "updateOffer";
const UPDATES_KEY = "updates";
const CHECK_VARIABLE = "FLEX_PATCHBAY_UPDATE_CHECK";
const CHECK_OFF_VALUE = "off";

// why: automatic updates are opt-in and the check is on by default (feat: updates SPEC); the environment switch wins over the page, so an admin can keep a machine from calling the registry
function createUpdateChoicesStore(
  directory: string,
  environment: Readonly<Record<string, string | undefined>>,
): UpdateChoicesStore {
  const choices = createChoicesStore(directory);
  const isCheckSetByEnvironment = environment[CHECK_VARIABLE]?.toLowerCase() === CHECK_OFF_VALUE;

  const read = async (): Promise<UpdateChoices> => {
    const stored = await choices.read();
    const updates = isRecord(stored[UPDATES_KEY]) ? stored[UPDATES_KEY] : {};
    const current: UpdateChoices = {
      offer: stored[OFFER_KEY] === "answered" ? "answered" : "open",
      isAutomatic: updates.automatic === true,
      isCheckOn: !isCheckSetByEnvironment && updates.check !== false,
      isCheckSetByEnvironment,
    };

    return current;
  };

  const answerOffer = () => choices.change((stored) => ({ ...stored, [OFFER_KEY]: "answered" }));

  // why: a choice made from Status or the CLI also ends the first-run offer, as the shortcut switch does
  const save = (change: UpdateChoiceChange) =>
    choices.change((stored) => {
      const kept = isRecord(stored[UPDATES_KEY]) ? stored[UPDATES_KEY] : {};
      const updates = { ...kept, ...change };
      const saved = { ...stored, [OFFER_KEY]: "answered", [UPDATES_KEY]: updates };

      return saved;
    });

  const store: UpdateChoicesStore = { read, answerOffer, save };

  return store;
}

export type { UpdateChoiceChange, UpdateChoices, UpdateChoicesStore, UpdateOffer };
export { CHECK_VARIABLE, createUpdateChoicesStore };
