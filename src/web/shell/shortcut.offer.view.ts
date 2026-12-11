import type { ServerFacts } from "@/api/api.contract.ts";
import type { TextKey } from "@/i18n/text.en.ts";
import { type Desktop, detectDesktop } from "@/status/status.view.ts";

const OFFER_DETAILS: Readonly<Record<Desktop, TextKey>> = {
  windows: "offer.detailWindows",
  mac: "offer.detailMac",
  linux: "offer.detailLinux",
  other: "offer.detailOther",
};

// why: the offer shows once, on a global install whose shortcut is off; "unavailable" means an npx cache or a checkout, where a shortcut would point at a folder that can vanish (SPEC 2)
function shouldOfferShortcuts(facts: ServerFacts | undefined): boolean {
  const isOffered = facts?.shortcutOffer === "open" && facts.shortcut?.state === "off";

  return isOffered;
}

function describeOfferPlace(userAgent: string): TextKey {
  const detail = OFFER_DETAILS[detectDesktop(userAgent)];

  return detail;
}

// why: an installed app window reports display-mode standalone; it opens / with no code, so after a restart it lands on the get-in screen and needs its own advice (SPEC 4)
function isInstalledWindow(matches: (query: string) => boolean): boolean {
  const isStandalone = matches("(display-mode: standalone)");

  return isStandalone;
}

export { describeOfferPlace, isInstalledWindow, shouldOfferShortcuts };
