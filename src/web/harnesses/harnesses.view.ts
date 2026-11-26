import type { HarnessState, HarnessView, RouteSetting } from "@/api/api.contract.ts";
import type { BadgeProps } from "@/components/ui/badge.tsx";
import type { TextKey } from "@/i18n/text.en.ts";

const WILDCARD_SUFFIX = "*";
const CATCH_ALL = "*";
// why: the proxy lists this name when a catch-all route exists, and any name reaches that route (Routes screen SPEC)
const AUTO_MODEL = "auto";

const STATE_LABELS: Readonly<Record<HarnessState, TextKey>> = {
  connected: "harnesses.connected",
  "outdated-token": "harnesses.outdatedToken",
  "not-connected": "harnesses.notConnected",
  "other-address": "harnesses.otherAddress",
  unreadable: "harnesses.unreadable",
};

const STATE_TONES: Readonly<Record<HarnessState, NonNullable<BadgeProps["tone"]>>> = {
  connected: "success",
  "outdated-token": "warning",
  "not-connected": "neutral",
  "other-address": "warning",
  unreadable: "destructive",
};

// why: a harness must ask for a name the proxy can route, so the choices are the exact route names, plus auto for the catch-all
function listModelChoices(routes: readonly RouteSetting[]): string[] {
  const names = routes.map((route) => route.model);
  const autoNames = names.includes(CATCH_ALL) ? [AUTO_MODEL] : [];
  const choices = [
    ...new Set([...names.filter((model) => !model.endsWith(WILDCARD_SUFFIX)), ...autoNames]),
  ];

  return choices;
}

function chooseInitialModel(view: HarnessView, choices: readonly string[]): string {
  const current = view.model !== undefined && choices.includes(view.model) ? view.model : undefined;
  const initial = current ?? (view.needsModel ? (choices[0] ?? "") : "");

  return initial;
}

const VISIBLE_TOKEN_TAIL = 4;

// why: the page shows the token's tail only; Copy puts the whole value on the clipboard without painting it
function maskToken(token: string): string {
  const masked = `••••${token.slice(-VISIBLE_TOKEN_TAIL)}`;

  return masked;
}

export { chooseInitialModel, listModelChoices, maskToken, STATE_LABELS, STATE_TONES };
