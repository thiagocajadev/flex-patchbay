import type { HarnessState, HarnessView, RouteSetting } from "@/api/api.contract.ts";
import type { BadgeProps } from "@/components/ui/badge.tsx";
import type { TextKey } from "@/i18n/text.en.ts";

const WILDCARD_SUFFIX = "*";

const STATE_LABELS: Readonly<Record<HarnessState, TextKey>> = {
  connected: "harnesses.connected",
  "not-connected": "harnesses.notConnected",
  "other-address": "harnesses.otherAddress",
  unreadable: "harnesses.unreadable",
};

const STATE_TONES: Readonly<Record<HarnessState, NonNullable<BadgeProps["tone"]>>> = {
  connected: "success",
  "not-connected": "neutral",
  "other-address": "warning",
  unreadable: "destructive",
};

// why: a harness must ask for a name the proxy can route, so the choices are the exact route names; patterns cannot be asked for
function listModelChoices(routes: readonly RouteSetting[]): string[] {
  const names = routes
    .map((route) => route.model)
    .filter((model) => !model.endsWith(WILDCARD_SUFFIX));

  return names;
}

function chooseInitialModel(view: HarnessView, choices: readonly string[]): string {
  const current = view.model !== undefined && choices.includes(view.model) ? view.model : undefined;
  const initial = current ?? (view.needsModel ? (choices[0] ?? "") : "");

  return initial;
}

export { chooseInitialModel, listModelChoices, STATE_LABELS, STATE_TONES };
