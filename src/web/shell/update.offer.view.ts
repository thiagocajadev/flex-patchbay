import type { ServerFacts } from "@/api/api.contract.ts";
import { shouldOfferShortcuts } from "./shortcut.offer.view.ts";

// why: npm i -g has no honest moment to ask, so the page offers automatic updates once, on an install that can update itself, and never while the shortcut offer is on screen (feat: updates SPEC, plan decision 9)
function shouldOfferAutomaticUpdates(facts: ServerFacts | undefined): boolean {
  const update = facts?.update;
  const isOffered =
    update !== undefined &&
    update.offer === "open" &&
    !update.isAutomatic &&
    update.state !== "unavailable" &&
    !shouldOfferShortcuts(facts);

  return isOffered;
}

export { shouldOfferAutomaticUpdates };
