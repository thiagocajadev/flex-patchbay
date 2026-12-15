import type {
  ApiResult,
  ProvenanceVerdict,
  ServerFacts,
  UpdateFacts,
  UpdateReason,
} from "@/api/api.contract.ts";
import type { TextKey } from "@/i18n/text.en.ts";
import type { Language, TextParams } from "@/i18n/text.format.ts";

type UpdateSummary = { key: TextKey; params: TextParams };

type UpdateSwitchId = "automatic" | "check";

type UpdateView = {
  summary: UpdateSummary;
  checked: string | undefined;
  target: string | undefined;
  canUpdate: boolean;
  switches: readonly UpdateSwitchId[];
  isWorking: boolean;
  installCommand: string | undefined;
  releaseNotesUrl: string | undefined;
  provenanceKey: TextKey | undefined;
  isUnverified: boolean;
  stopped: StoppedNotice | undefined;
};

type StoppedNotice = { key: TextKey; params: TextParams };

// why: the old proxy answers "waiting" or "installing" until it hands its port over, then nothing answers while npm installs, then the new pid does
type UpdateWatch = { oldPid: number; oldVersion: string; target: string; downSinceMs?: number };

type UpdateJudgment =
  | { outcome: "waiting"; watch: UpdateWatch }
  | { outcome: "updated" }
  | { outcome: "rolled-back" }
  | { outcome: "not-started" }
  | { outcome: "timed-out"; fix: string };

const RELEASES_URL = "https://github.com/thiagocajadev/flex-patchbay/releases/tag/v";
const INSTALL_COMMAND = "npm i -g flex-patchbay";
const MS_PER_HOUR = 3_600_000;
const HOURS_PER_DAY = 24;
const OFFLINE_STATUS = 0;
const UNAUTHORIZED_STATUS = 401;
// why: npm may take up to 5 min on a cold cache, and the new proxy has 30 s to answer
const UPDATE_TIMEOUT_MS = 6 * 60_000;
const CHECKED_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: "short", timeStyle: "short" };
const SOAK_END_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };
const UNAVAILABLE_KEYS: Readonly<Partial<Record<UpdateReason, TextKey>>> = {
  linked: "update.unavailableLinked",
  "not-global": "update.unavailableGlobal",
  foreground: "update.unavailableForeground",
};
const AVAILABLE_KEYS: Readonly<Partial<Record<UpdateReason, TextKey>>> = {
  major: "update.availableMajor",
  provenance: "update.availableUnverified",
};
const WORKING_STATES: ReadonlySet<UpdateFacts["state"]> = new Set(["waiting", "installing"]);
// why: an install that cannot update itself (npm link, a checkout, npx, --foreground) would show the automatic switch locked off with no reason beside it
const SELF_UPDATING_SWITCHES: readonly UpdateSwitchId[] = ["automatic", "check"];
const CHECK_ONLY_SWITCHES: readonly UpdateSwitchId[] = ["check"];
// why: the latest known version can be older than this one (a checkout ahead of npm), so the notes link shows only while a newer version is in play
const NO_NEWS_STATES: ReadonlySet<UpdateFacts["state"]> = new Set(["current", "unavailable"]);
const PROVENANCE_KEYS: Readonly<Record<ProvenanceVerdict, TextKey>> = {
  verified: "update.provenanceVerified",
  missing: "update.provenanceMissing",
  mismatch: "update.provenanceMismatch",
  unchecked: "update.provenanceUnchecked",
};

function buildUpdateView(update: UpdateFacts, language: Language, nowMs: number): UpdateView {
  const target = update.latest?.version;
  const isSoaking = update.state === "waiting" && update.reason === "soak";
  const canUpdate =
    target !== undefined &&
    (update.state === "available" || update.state === "failed" || isSoaking);
  const isNewsInPlay = target !== undefined && !NO_NEWS_STATES.has(update.state);
  const provenance = isNewsInPlay ? update.latest?.provenance : undefined;
  const view: UpdateView = {
    summary: describeUpdateSummary(update, language, nowMs),
    checked:
      update.checkedAt === undefined
        ? undefined
        : new Date(update.checkedAt).toLocaleString(language, CHECKED_FORMAT),
    target,
    canUpdate,
    switches: update.state === "unavailable" ? CHECK_ONLY_SWITCHES : SELF_UPDATING_SWITCHES,
    isWorking: WORKING_STATES.has(update.state) && !isSoaking,
    installCommand: update.reason === "not-global" ? INSTALL_COMMAND : undefined,
    releaseNotesUrl: isNewsInPlay ? `${RELEASES_URL}${target}` : undefined,
    provenanceKey: provenance === undefined ? undefined : PROVENANCE_KEYS[provenance],
    isUnverified: provenance !== undefined && provenance !== "verified",
    stopped: describeStoppedNotice(update, language),
  };

  return view;
}

function describeUpdateSummary(
  update: UpdateFacts,
  language: Language,
  nowMs: number,
): UpdateSummary {
  const { latest } = update;

  if (update.state === "unavailable") {
    const key = UNAVAILABLE_KEYS[update.reason ?? "not-global"] ?? "update.unavailableGlobal";
    const unavailable: UpdateSummary = { key, params: {} };

    return unavailable;
  }

  if (latest === undefined || update.state === "current") {
    const isUnknown = latest === undefined && !update.isCheckOn;
    const current: UpdateSummary = {
      key: isUnknown ? "update.checkOff" : "update.current",
      params: { current: update.current },
    };

    return current;
  }

  const params: TextParams = {
    version: latest.version,
    current: update.current,
    age: describeAge(latest.publishedAt, language, nowMs),
    date: new Date(latest.soakEndsAt).toLocaleString(language, SOAK_END_FORMAT),
    hours: update.soakHours,
  };
  const summary: UpdateSummary = { key: pickSummaryKey(update), params };

  return summary;
}

function pickSummaryKey(update: UpdateFacts): TextKey {
  const availableKey = update.reason === undefined ? undefined : AVAILABLE_KEYS[update.reason];
  const keys: Readonly<Record<UpdateFacts["state"], TextKey>> = {
    current: "update.current",
    available: availableKey ?? "update.available",
    waiting: update.reason === "soak" ? "update.waitingSoak" : "update.waitingBusy",
    installing: "update.installing",
    failed: "update.failed",
    unavailable: "update.unavailableGlobal",
  };
  const key = keys[update.state];

  return key;
}

// why: the age of a version is what tells a person whether others have run it yet, so it reads in hours under a day and in days after
function describeAge(publishedAt: string, language: Language, nowMs: number): string {
  const hours = Math.max(0, Math.round((nowMs - Date.parse(publishedAt)) / MS_PER_HOUR));
  const format = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  const age =
    hours < HOURS_PER_DAY
      ? format.format(-hours, "hour")
      : format.format(-Math.floor(hours / HOURS_PER_DAY), "day");

  return age;
}

function describeStoppedNotice(update: UpdateFacts, language: Language): StoppedNotice | undefined {
  const { stopped } = update;

  if (stopped === undefined) {
    return undefined;
  }

  const notice: StoppedNotice = {
    key: "update.stoppedDetail",
    params: {
      date: new Date(stopped.at).toLocaleString(language, CHECKED_FORMAT),
      version: stopped.version,
      reason: stopped.reason,
    },
  };

  return notice;
}

function judgeUpdateAnswer(
  watch: UpdateWatch,
  answer: ApiResult<ServerFacts>,
  nowMs: number,
): UpdateJudgment {
  if (answer.isOk) {
    return judgeAnsweringProxy(watch, answer.value);
  }

  const isDown = answer.problem.status === OFFLINE_STATUS;
  const downSinceMs = watch.downSinceMs ?? (isDown ? nowMs : undefined);
  // why: a new proxy that did not receive this page's session refuses it; reloading then shows the way back in
  const isRefusedByNewProxy =
    downSinceMs !== undefined && answer.problem.status === UNAUTHORIZED_STATUS;
  const isLate = downSinceMs !== undefined && nowMs - downSinceMs > UPDATE_TIMEOUT_MS;
  const judgment: UpdateJudgment = isRefusedByNewProxy
    ? { outcome: "updated" }
    : isLate
      ? { outcome: "timed-out", fix: `${INSTALL_COMMAND}@${watch.oldVersion}` }
      : {
          outcome: "waiting",
          watch: { ...watch, ...(downSinceMs === undefined ? {} : { downSinceMs }) },
        };

  return judgment;
}

function judgeAnsweringProxy(watch: UpdateWatch, facts: ServerFacts): UpdateJudgment {
  if (facts.pid !== undefined && facts.pid !== watch.oldPid) {
    const changed: UpdateJudgment =
      facts.version === watch.target ? { outcome: "updated" } : { outcome: "rolled-back" };

    return changed;
  }

  // why: the old proxy that answers again after going quiet, or that stopped waiting and installing, took its port back
  const update = facts.update;
  const isStillWorking =
    update?.state === "installing" || (update?.state === "waiting" && update.reason === "busy");
  const judgment: UpdateJudgment =
    watch.downSinceMs !== undefined || !isStillWorking
      ? { outcome: "not-started" }
      : { outcome: "waiting", watch };

  return judgment;
}

export type {
  StoppedNotice,
  UpdateJudgment,
  UpdateSummary,
  UpdateSwitchId,
  UpdateView,
  UpdateWatch,
};
export { buildUpdateView, judgeUpdateAnswer };
