import type { Provider } from "./provider.registry.ts";
import type { UsageCounter } from "./usage.counter.ts";

type AttemptTimeouts = { firstByteMs: number; idleMs: number };

type AttemptWatch = {
  signal: AbortSignal;
  arm: (milliseconds: number) => void;
  pause: () => void;
};

type PaidCheck = { isAllowed: true } | { isAllowed: false; reason: string };

const SECOND_MS = 1000;
// why: a cloud model that answers sends its headers within 10 s even for a 20k-token agent prompt, and a harness closes the request near 90 s (Codex) to 300 s (Claude Code), so a model that hangs gives way after 60 s (measured 2026-11-27)
const DEFAULT_TIMEOUTS: AttemptTimeouts = { firstByteMs: 60 * SECOND_MS, idleMs: 120 * SECOND_MS };
// why: a local runtime on a CPU reads about 105 prompt tokens a second and sends its headers only after the whole prompt, so a 20k-token agent prompt needs about 3 minutes (Ollama SPEC, measured 2026-11-26)
const LOCAL_TIMEOUTS: AttemptTimeouts = { firstByteMs: 600 * SECOND_MS, idleMs: 120 * SECOND_MS };
const TIMEOUT_ERROR = "TimeoutError";
const ALLOWED: PaidCheck = { isAllowed: true };

// why: an upstream that never answers, or goes silent mid-stream, must free the request so the chain can move on (Epic 6 SPEC)
function watchAttempt(parent: AbortSignal): AttemptWatch {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pause = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const watch: AttemptWatch = {
    signal: AbortSignal.any([parent, controller.signal]),
    arm: (milliseconds) => {
      pause();
      timer = setTimeout(() => {
        const seconds = Math.round(milliseconds / SECOND_MS);

        controller.abort(
          new DOMException(`the provider sent nothing for ${seconds} s`, TIMEOUT_ERROR),
        );
      }, milliseconds);
    },
    pause,
  };

  return watch;
}

// why: a paid provider answers only when its settings opt in; any provider with a daily cap, free tiers included, counts each request toward it
async function checkPaidEntry(
  provider: Provider,
  usage: UsageCounter | undefined,
): Promise<PaidCheck> {
  const isPaid = provider.tier === "paid";

  if (isPaid && provider.allowPaid !== true) {
    const refused: PaidCheck = {
      isAllowed: false,
      reason: `skipped: ${provider.label} is a paid provider and its settings do not set allowPaid`,
    };

    return refused;
  }

  const isCounted = isPaid || provider.dailyRequestCap !== undefined;
  const reservation =
    usage === undefined || !isCounted
      ? "reserved"
      : await usage.reserve(provider.id, provider.dailyRequestCap);
  const checked: PaidCheck =
    reservation === "reserved"
      ? ALLOWED
      : {
          isAllowed: false,
          reason:
            reservation === "capped"
              ? `skipped: ${provider.label} reached its daily cap of ${provider.dailyRequestCap} requests`
              : `skipped: the daily count of ${provider.label} cannot be saved in usage.json`,
        };

  return checked;
}

export type { AttemptTimeouts, AttemptWatch, PaidCheck };

function selectTimeouts(provider: Provider): AttemptTimeouts {
  const timeouts = provider.keyVariable === undefined ? LOCAL_TIMEOUTS : DEFAULT_TIMEOUTS;

  return timeouts;
}

export { checkPaidEntry, DEFAULT_TIMEOUTS, LOCAL_TIMEOUTS, selectTimeouts, watchAttempt };
