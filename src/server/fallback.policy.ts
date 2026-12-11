// why: a quota of the account, not of one model, ends at a reset the provider announces; OpenRouter's free daily cap is one (openrouter.ai/docs/api/reference/limits)
type AccountQuota = { isDaily: boolean; resetsAt?: number };

type UpstreamFailure =
  | { kind: "http"; status: number; retryAfter?: string; quota?: AccountQuota }
  | { kind: "network"; code?: string }
  | { kind: "timeout" }
  | { kind: "cancelled" };

type FailureClass =
  | "rate_limited"
  | "auth"
  | "billing"
  | "model_not_found"
  | "server"
  | "network"
  | "invalid_request"
  | "cancelled";

type CooldownScope = "provider" | "entry";

type Cooldown = { scope: CooldownScope; durationMs: number };

type FallbackStep =
  | { action: "retry_same"; delayMs: number }
  | { action: "next_entry"; cooldown?: Cooldown }
  | { action: "stop" };

type FailedAttempt = {
  failure: UpstreamFailure;
  // why: counts from 1, the first try of this entry, so 1 allows one retry and 2 moves on
  attempt: number;
  isStreamCommitted: boolean;
  now: number;
};

type ChainEntry = { provider: string; model: string };

type ActiveCooldown =
  | { scope: "provider"; provider: string; endsAt: number }
  | { scope: "entry"; provider: string; model: string; endsAt: number };

// why: no model ends the whole provider's rests, the provider-wide one and every entry's
type CooldownTarget = { provider: string; model?: string };

type CooldownTracker = {
  coolDown: (entry: ChainEntry, cooldown: Cooldown) => void;
  cooldownEndsAt: (entry: ChainEntry) => number | undefined;
  list: () => ActiveCooldown[];
  end: (target: CooldownTarget) => void;
};

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MAX_ATTEMPTS_PER_ENTRY = 2;
const RETRY_DELAY_MS = 500;
const RATE_LIMIT_COOLDOWN_MS = MINUTE_MS;
const MAX_COOLDOWN_MS = DAY_MS;
const AUTH_COOLDOWN_MS = 5 * MINUTE_MS;
// why: an account out of credit fails in under a second, so a short rest brings it back soon after credit is added
const BILLING_COOLDOWN_MS = 5 * MINUTE_MS;
const MODEL_NOT_FOUND_COOLDOWN_MS = 5 * MINUTE_MS;
const TRANSIENT_COOLDOWN_MS = 30 * SECOND_MS;
const TIMEOUT_COOLDOWN_MS = 5 * MINUTE_MS;
// why: a per-minute window also reaches zero, so only a reset further away than one window rests the whole provider
const ACCOUNT_QUOTA_MIN_MS = 2 * MINUTE_MS;
const DAILY_QUOTA_COOLDOWN_MS = 60 * MINUTE_MS;
const RETRY_AFTER_SECONDS = /^\d+(?:\.\d+)?$/;
const RETRY_AFTER_HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

const HTTP_STATUS_CLASSES: ReadonlyMap<number, FailureClass> = new Map([
  [401, "auth"],
  [402, "billing"],
  [403, "auth"],
  [404, "model_not_found"],
  [408, "network"],
  [429, "rate_limited"],
  [529, "server"],
]);

const FIXED_COOLDOWNS: ReadonlyMap<FailureClass, Cooldown> = new Map<FailureClass, Cooldown>([
  ["auth", { scope: "provider", durationMs: AUTH_COOLDOWN_MS }],
  ["billing", { scope: "provider", durationMs: BILLING_COOLDOWN_MS }],
  ["model_not_found", { scope: "entry", durationMs: MODEL_NOT_FOUND_COOLDOWN_MS }],
  ["server", { scope: "entry", durationMs: TRANSIENT_COOLDOWN_MS }],
  ["network", { scope: "entry", durationMs: TRANSIENT_COOLDOWN_MS }],
]);

function decideNextStep(failed: FailedAttempt): FallbackStep {
  const failureClass = classifyFailure(failed.failure);

  if (failed.isStreamCommitted || failureClass === "cancelled") {
    const stop: FallbackStep = { action: "stop" };

    return stop;
  }

  // why: a timeout already waited the full first-byte wait, so it moves on instead of waiting that long again (Epic 6 review)
  const isTransient =
    (failureClass === "server" || failureClass === "network") && failed.failure.kind !== "timeout";

  if (isTransient && failed.attempt < MAX_ATTEMPTS_PER_ENTRY) {
    const retry: FallbackStep = { action: "retry_same", delayMs: RETRY_DELAY_MS };

    return retry;
  }

  const cooldown = deriveCooldown(failureClass, failed);
  const nextEntry: FallbackStep =
    cooldown === undefined ? { action: "next_entry" } : { action: "next_entry", cooldown };

  return nextEntry;
}

function classifyFailure(failure: UpstreamFailure): FailureClass {
  if (failure.kind !== "http") {
    const transportClass: FailureClass = failure.kind === "cancelled" ? "cancelled" : "network";

    return transportClass;
  }

  const knownClass = HTTP_STATUS_CLASSES.get(failure.status);

  if (knownClass !== undefined) {
    return knownClass;
  }

  const rangeClass: FailureClass = failure.status >= 500 ? "server" : "invalid_request";

  return rangeClass;
}

function deriveCooldown(failureClass: FailureClass, failed: FailedAttempt): Cooldown | undefined {
  // why: a model that hung once tends to hang again, and each try costs the whole wait, so it rests longer than a quick server error (measured 2026-11-27)
  if (failed.failure.kind === "timeout") {
    const timeoutCooldown: Cooldown = { scope: "entry", durationMs: TIMEOUT_COOLDOWN_MS };

    return timeoutCooldown;
  }

  const accountCooldown = deriveAccountCooldown(failed);

  if (failureClass === "rate_limited" && accountCooldown !== undefined) {
    return accountCooldown;
  }

  if (failureClass === "rate_limited") {
    const rateLimitCooldown: Cooldown = {
      scope: "entry",
      durationMs: deriveRateLimitDuration(failed),
    };

    return rateLimitCooldown;
  }

  const fixedCooldown = FIXED_COOLDOWNS.get(failureClass);

  return fixedCooldown;
}

function deriveAccountCooldown(failed: FailedAttempt): Cooldown | undefined {
  const quota = failed.failure.kind === "http" ? failed.failure.quota : undefined;
  const announcedMs = quota?.resetsAt === undefined ? undefined : quota.resetsAt - failed.now;
  // why: a reset already past, from clock drift, would rest the provider for nothing, so a daily quota falls back to the default rest
  const untilResetMs = announcedMs !== undefined && announcedMs > 0 ? announcedMs : undefined;
  const isAccountWide =
    quota !== undefined && (quota.isDaily || (untilResetMs ?? 0) > ACCOUNT_QUOTA_MIN_MS);

  if (!isAccountWide) {
    return undefined;
  }

  const durationMs = Math.min(untilResetMs ?? DAILY_QUOTA_COOLDOWN_MS, MAX_COOLDOWN_MS);
  const cooldown: Cooldown = { scope: "provider", durationMs };

  return cooldown;
}

function deriveRateLimitDuration(failed: FailedAttempt): number {
  const retryAfter = failed.failure.kind === "http" ? failed.failure.retryAfter : undefined;
  const announcedMs =
    retryAfter === undefined ? undefined : parseRetryAfter(retryAfter.trim(), failed.now);
  const durationMs = Math.min(announcedMs ?? RATE_LIMIT_COOLDOWN_MS, MAX_COOLDOWN_MS);

  return durationMs;
}

function parseRetryAfter(retryAfter: string, now: number): number | undefined {
  if (RETRY_AFTER_SECONDS.test(retryAfter)) {
    const delayMs = Number(retryAfter) * SECOND_MS;

    return delayMs;
  }

  if (!RETRY_AFTER_HTTP_DATE.test(retryAfter)) {
    return undefined;
  }

  const announcedAt = Date.parse(retryAfter);

  const untilAnnouncedMs = Math.max(announcedAt - now, 0);

  return untilAnnouncedMs;
}

function createCooldownTracker(clock: () => number = Date.now): CooldownTracker {
  const activeByKey = new Map<string, ActiveCooldown>();

  const coolDown = (entry: ChainEntry, cooldown: Cooldown) => {
    const key = cooldown.scope === "provider" ? providerKey(entry) : entryKey(entry);
    const endsAt = Math.max(activeByKey.get(key)?.endsAt ?? 0, clock() + cooldown.durationMs);
    const active: ActiveCooldown =
      cooldown.scope === "provider"
        ? { scope: "provider", provider: entry.provider, endsAt }
        : { scope: "entry", provider: entry.provider, model: entry.model, endsAt };

    activeByKey.set(key, active);
  };

  const cooldownEndsAt = (entry: ChainEntry) => {
    const latestEnd = Math.max(
      activeByKey.get(providerKey(entry))?.endsAt ?? 0,
      activeByKey.get(entryKey(entry))?.endsAt ?? 0,
    );
    const endsAt = latestEnd > clock() ? latestEnd : undefined;

    return endsAt;
  };

  const list = () => {
    const now = clock();
    const active = [...activeByKey.values()].filter((cooldown) => cooldown.endsAt > now);

    return active;
  };

  const end = (target: CooldownTarget) => {
    const endedKeys = [...activeByKey.entries()]
      .filter(([, active]) => isCooldownTarget(active, target))
      .map(([key]) => key);

    for (const key of endedKeys) {
      activeByKey.delete(key);
    }
  };

  const tracker: CooldownTracker = { coolDown, cooldownEndsAt, list, end };

  return tracker;
}

function isCooldownTarget(active: ActiveCooldown, target: CooldownTarget): boolean {
  const isSameProvider = active.provider === target.provider;
  const isTargeted =
    target.model === undefined
      ? isSameProvider
      : isSameProvider && active.scope === "entry" && active.model === target.model;

  return isTargeted;
}

function providerKey(entry: ChainEntry): string {
  const key = `provider:${entry.provider}`;

  return key;
}

function entryKey(entry: ChainEntry): string {
  const key = `entry:${entry.provider}:${entry.model}`;

  return key;
}

export type {
  AccountQuota,
  ActiveCooldown,
  ChainEntry,
  Cooldown,
  CooldownTarget,
  CooldownTracker,
  FailedAttempt,
  FailureClass,
  FallbackStep,
  UpstreamFailure,
};
export { classifyFailure, createCooldownTracker, decideNextStep };
