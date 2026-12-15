import type {
  HarnessState,
  HarnessStorage,
  HarnessView,
  OfferedModel,
} from "@/api/api.contract.ts";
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

// why: a credential harness reads its token on demand, so its message asks for a re-check there instead of a restart
const DONE_TEXTS: Readonly<
  Record<HarnessStorage, Readonly<Record<"connected" | "disconnected", TextKey>>>
> = {
  file: { connected: "harnesses.connectedDone", disconnected: "harnesses.disconnectedDone" },
  credential: {
    connected: "harnesses.credentialConnectedDone",
    disconnected: "harnesses.credentialDisconnectedDone",
  },
};

const STATE_TONES: Readonly<Record<HarnessState, NonNullable<BadgeProps["tone"]>>> = {
  connected: "success",
  "outdated-token": "warning",
  "outdated-setup": "warning",
  "not-connected": "neutral",
  "other-address": "warning",
  unreadable: "destructive",
};

const CALM_TONES: ReadonlySet<NonNullable<BadgeProps["tone"]>> = new Set(["success", "neutral"]);

// why: a folded card hides its warning, so a harness whose badge asks for attention starts open
function isHarnessOpenAtStart(view: HarnessView): boolean {
  const isOpen = view.detail !== undefined || !CALM_TONES.has(STATE_TONES[view.state]);

  return isOpen;
}

// why: the server offers the names it can route in the Any model order; the page groups them by heading, keeps that order inside each one, and puts first the heading whose model comes first, so paid models placed first in the queue lead
function groupModelChoices(models: readonly OfferedModel[]): ModelGroup[] {
  const isRouteModel = (model: OfferedModel): boolean =>
    model.kind === "route" || model.kind === "auto";
  const groups: ModelGroup[] = [
    { labelKey: "harnesses.modelRoutes", models: models.filter(isRouteModel) },
    { labelKey: "harnesses.modelFree", models: models.filter((model) => model.kind === "free") },
    { labelKey: "harnesses.modelPaid", models: models.filter((model) => model.kind === "paid") },
  ];
  const firstPosition = (group: ModelGroup): number =>
    models.indexOf(group.models[0] as OfferedModel);
  const filled = groups
    .filter((group) => group.models.length > 0)
    .sort((first, second) => firstPosition(first) - firstPosition(second));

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
export {
  chooseInitialModel,
  DONE_TEXTS,
  groupModelChoices,
  isHarnessOpenAtStart,
  maskToken,
  STATE_LABELS,
  STATE_TONES,
};
