import type {
  ActiveCooldown,
  ApiResult,
  FailureClass,
  RequestRecord,
  ServerFacts,
} from "@/api/api.contract.ts";
import type { BadgeProps } from "@/components/ui/badge.tsx";
import type { TextKey } from "@/i18n/text.en.ts";
import type { Language } from "@/i18n/text.format.ts";

type RequestRow = {
  id: number;
  time: string;
  model: string;
  isStream: boolean;
  answeredBy: string | undefined;
  failures: { key: string; target: string; reason: TextKey; count: number }[];
  resultTone: NonNullable<BadgeProps["tone"]>;
  resultLabel: { text: TextKey } | { code: number };
  detail: string | undefined;
  duration: string | undefined;
};

type CooldownRow = { key: string; provider: string; model: string | undefined; until: string };

type AutostartView =
  | { kind: "switch"; isOn: boolean }
  | { kind: "unavailable"; installCommand: string }
  | { kind: "unknown" };

type ServiceView = {
  mode: TextKey;
  version: string;
  pid: string | undefined;
  since: string | undefined;
  autostart: AutostartView;
  shortcut: AutostartView;
};

// why: the old process is seen gone before the new one answers; the same pid after that is the old process that took the port back
type RestartWatch = { oldPid: number; startedMs: number; hasSeenDown: boolean };

type RestartJudgment =
  | { outcome: "waiting"; watch: RestartWatch }
  | { outcome: "back" }
  | { outcome: "rolled-back" }
  | { outcome: "timed-out" };

type Desktop = "windows" | "mac" | "linux" | "other";

const STATUS_OK = 200;
const OFFLINE_STATUS = 0;
const UNAUTHORIZED_STATUS = 401;
// why: the successor waits up to 15 s for its own start, so the page gives it that plus the close and the launch
const RESTART_TIMEOUT_MS = 20_000;
// why: a request refused before its body was read (a wrong token, a body that is not JSON) names no model
const NO_MODEL = "—";
const MILLISECONDS_PER_SECOND = 1000;
const TIME_FORMAT: Intl.DateTimeFormatOptions = {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
};
const UNKNOWN_AUTOSTART: AutostartView = { kind: "unknown" };
const SINCE_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: "short", timeStyle: "short" };
const SHORTCUT_HINTS: Readonly<Record<Desktop, TextKey>> = {
  windows: "status.shortcutHintWindows",
  mac: "status.shortcutHintMac",
  linux: "status.shortcutHintLinux",
  other: "status.shortcutHintOther",
};
const REASON_LABELS: Readonly<Record<FailureClass, TextKey>> = {
  rate_limited: "status.reasonRateLimited",
  billing: "status.reasonBilling",
  auth: "status.reasonAuth",
  model_not_found: "status.reasonModelNotFound",
  server: "status.reasonServer",
  network: "status.reasonNetwork",
  invalid_request: "status.reasonInvalidRequest",
  cancelled: "status.reasonCancelled",
};

function buildRequestRows(records: readonly RequestRecord[], language: Language): RequestRow[] {
  const rows = records.map((record) => {
    const row: RequestRow = {
      id: record.id,
      time: formatClock(Date.parse(record.startedAt), language),
      model: record.requestedModel === "" ? NO_MODEL : record.requestedModel,
      isStream: record.isStream,
      answeredBy:
        record.answeredBy === undefined
          ? undefined
          : `${record.answeredBy.provider} · ${record.answeredBy.model}`,
      failures: groupFailures(record),
      resultTone: describeTone(record),
      resultLabel:
        record.status === undefined ? { text: "status.inProgress" } : { code: record.status },
      detail: record.status === STATUS_OK ? undefined : record.detail,
      duration: record.durationMs === undefined ? undefined : formatDuration(record.durationMs),
    };

    return row;
  });

  return rows;
}

// why: a retry on the same entry repeats the same line, so repeats collapse into one line with a count
function groupFailures(record: RequestRecord): RequestRow["failures"] {
  const groups: RequestRow["failures"] = [];

  for (const attempt of record.attempts.filter((candidate) => !candidate.isAnswered)) {
    const target = `${attempt.provider} · ${attempt.model}`;
    const reason = REASON_LABELS[attempt.reason ?? "server"];
    const last = groups.at(-1);

    if (last !== undefined && last.target === target && last.reason === reason) {
      last.count += 1;
      continue;
    }

    groups.push({ key: `${groups.length}-${target}`, target, reason, count: 1 });
  }

  return groups;
}

function describeTone(record: RequestRecord): RequestRow["resultTone"] {
  const tone: RequestRow["resultTone"] =
    record.status === undefined
      ? "neutral"
      : record.status === STATUS_OK && record.detail === undefined
        ? "success"
        : record.status === STATUS_OK
          ? "warning"
          : "destructive";

  return tone;
}

function buildCooldownRows(
  cooldowns: readonly ActiveCooldown[],
  language: Language,
): CooldownRow[] {
  const rows = [...cooldowns]
    .sort((first, second) => first.endsAt - second.endsAt)
    .map((cooldown) => {
      const model = cooldown.scope === "entry" ? cooldown.model : undefined;
      const row: CooldownRow = {
        key: `${cooldown.provider}:${model ?? ""}`,
        provider: cooldown.provider,
        model,
        until: formatClock(cooldown.endsAt, language),
      };

      return row;
    });

  return rows;
}

// why: a server before 0.9.0 reports no pid, mode or autostart, so each fact is optional and the switch falls back to "unknown"
function buildServiceView(facts: ServerFacts, language: Language): ServiceView {
  const view: ServiceView = {
    mode: facts.mode === "service" ? "status.serviceBackground" : "status.serviceForeground",
    version: facts.version,
    pid: facts.pid === undefined ? undefined : String(facts.pid),
    since:
      facts.startedAt === undefined
        ? undefined
        : new Date(facts.startedAt).toLocaleString(language, SINCE_FORMAT),
    autostart: describeAutostart(facts.autostart),
    shortcut: describeAutostart(facts.shortcut),
  };

  return view;
}

function describeAutostart(autostart: ServerFacts["autostart"]): AutostartView {
  if (autostart === undefined) {
    return UNKNOWN_AUTOSTART;
  }

  const view: AutostartView =
    autostart.state === "unavailable"
      ? { kind: "unavailable", installCommand: autostart.installCommand }
      : { kind: "switch", isOn: autostart.state === "on" };

  return view;
}

function judgeRestartAnswer(
  watch: RestartWatch,
  answer: ApiResult<ServerFacts>,
  nowMs: number,
): RestartJudgment {
  const pid = answer.isOk ? answer.value.pid : undefined;
  const isDown = !answer.isOk && answer.problem.status === OFFLINE_STATUS;
  const seen: RestartWatch = { ...watch, hasSeenDown: watch.hasSeenDown || isDown };
  // why: a successor that did not receive this page's session refuses it; reloading then shows the way back in instead of waiting out the 20 s
  const isRefusedBySuccessor =
    seen.hasSeenDown && !answer.isOk && answer.problem.status === UNAUTHORIZED_STATUS;
  const judgment: RestartJudgment =
    (pid !== undefined && pid !== watch.oldPid) || isRefusedBySuccessor
      ? { outcome: "back" }
      : pid === watch.oldPid && seen.hasSeenDown
        ? { outcome: "rolled-back" }
        : nowMs - watch.startedMs > RESTART_TIMEOUT_MS
          ? { outcome: "timed-out" }
          : { outcome: "waiting", watch: seen };

  return judgment;
}

// why: the page runs on the proxy's own machine (loopback only), so the browser's system names where the shortcut goes
function detectDesktop(userAgent: string): Desktop {
  const desktop: Desktop = /Windows/i.test(userAgent)
    ? "windows"
    : /Macintosh|Mac OS X/i.test(userAgent)
      ? "mac"
      : /Linux|X11|CrOS/i.test(userAgent)
        ? "linux"
        : "other";

  return desktop;
}

function describeShortcutPlace(userAgent: string): TextKey {
  const hint = SHORTCUT_HINTS[detectDesktop(userAgent)];

  return hint;
}

function formatClock(epochMs: number, language: Language): string {
  const clock = new Date(epochMs).toLocaleTimeString(language, TIME_FORMAT);

  return clock;
}

function formatDuration(milliseconds: number): string {
  const duration =
    milliseconds < MILLISECONDS_PER_SECOND
      ? `${milliseconds} ms`
      : `${(milliseconds / MILLISECONDS_PER_SECOND).toFixed(1)} s`;

  return duration;
}

export type {
  AutostartView,
  CooldownRow,
  Desktop,
  RequestRow,
  RestartJudgment,
  RestartWatch,
  ServiceView,
};
export {
  buildCooldownRows,
  buildRequestRows,
  buildServiceView,
  describeShortcutPlace,
  detectDesktop,
  formatDuration,
  judgeRestartAnswer,
};
