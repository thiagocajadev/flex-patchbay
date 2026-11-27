import type { HarnessState, HarnessView, OfferedModel } from "@/api/api.contract.ts";
import type { BadgeProps } from "@/components/ui/badge.tsx";
import type { TextKey } from "@/i18n/text.en.ts";

type ModelGroup = { labelKey: TextKey; models: OfferedModel[] };

const STATE_LABELS: Readonly<Record<HarnessState, TextKey>> = {
  connected: "harnesses.connected",
  "outdated-token": "harnesses.outdatedToken",
  "outdated-setup": "harnesses.outdatedSetup",
  "not-connected": "harnesses.notConnected",
  "other-address": "harnesses.otherAddress",
  unreadable: "harnesses.unreadable",
};

const STATE_TONES: Readonly<Record<HarnessState, NonNullable<BadgeProps["tone"]>>> = {
  connected: "success",
  "outdated-token": "warning",
  "outdated-setup": "warning",
  "not-connected": "neutral",
  "other-address": "warning",
  unreadable: "destructive",
};

// why: the server offers the names it can route, routes first, so the page shows them under two headings and never builds its own list
function groupModelChoices(models: readonly OfferedModel[]): ModelGroup[] {
  const groups: ModelGroup[] = [
    { labelKey: "harnesses.modelRoutes", models: models.filter((model) => model.kind !== "free") },
    { labelKey: "harnesses.modelFree", models: models.filter((model) => model.kind === "free") },
  ];
  const filled = groups.filter((group) => group.models.length > 0);

  return filled;
}

function chooseInitialModel(view: HarnessView, choices: readonly OfferedModel[]): string {
  const ids = choices.map((choice) => choice.id);
  const current = view.model !== undefined && ids.includes(view.model) ? view.model : undefined;
  const initial = current ?? (view.needsModel ? (ids[0] ?? "") : "");

  return initial;
}

const VISIBLE_TOKEN_TAIL = 4;

// why: the page shows the token's tail only; Copy puts the whole value on the clipboard without painting it
function maskToken(token: string): string {
  const masked = `••••${token.slice(-VISIBLE_TOKEN_TAIL)}`;

  return masked;
}

export type { ModelGroup };
export { chooseInitialModel, groupModelChoices, maskToken, STATE_LABELS, STATE_TONES };
