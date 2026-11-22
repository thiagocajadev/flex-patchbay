import fileSystem from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./file.write.ts";
import { isRecord } from "./inbound.contract.ts";

type Reservation = "reserved" | "capped" | "unsaved";

type UsageCounter = {
  reserve: (provider: string, dailyCap: number | undefined) => Promise<Reservation>;
};

type DailyUsage = { date: string; counts: Record<string, number> };

const USAGE_FILE = "usage.json";
const DATE_PART_LENGTH = 2;

// why: a cap that resets on every restart is no cap, so the day's counts live in the settings folder
function createUsageCounter(directory: string, clock: () => number = Date.now): UsageCounter {
  const file = path.join(directory, USAGE_FILE);
  let loaded: Promise<DailyUsage> | undefined;
  let pending: Promise<unknown> = Promise.resolve();
  const counter: UsageCounter = {
    reserve: (provider, dailyCap) => {
      const next = pending.then(() => reserveRequest(provider, dailyCap));

      pending = next.catch(() => undefined);

      return next;
    },
  };

  async function reserveRequest(
    provider: string,
    dailyCap: number | undefined,
  ): Promise<Reservation> {
    loaded ??= readUsage(file);
    const today = formatLocalDate(clock());
    const stored = await loaded;
    const usage: DailyUsage = stored.date === today ? stored : { date: today, counts: {} };
    const used = usage.counts[provider] ?? 0;

    if (dailyCap !== undefined && used >= dailyCap) {
      return "capped";
    }

    const counted: DailyUsage = { date: today, counts: { ...usage.counts, [provider]: used + 1 } };

    const saved = await writeAtomic(file, `${JSON.stringify(counted, null, 2)}\n`);

    // why: a count that cannot be saved would restart from zero on the next start, so the request is refused instead of spending past the cap
    if (!saved.isOk) {
      return "unsaved";
    }

    loaded = Promise.resolve(counted);

    return "reserved";
  }

  return counter;
}

// why: a missing or damaged file starts the day at zero, so a hand-edited file can only reset the count, never stop the proxy
async function readUsage(file: string): Promise<DailyUsage> {
  const empty: DailyUsage = { date: "", counts: {} };

  try {
    const parsed: unknown = JSON.parse(await fileSystem.readFile(file, "utf8"));
    const isValid =
      isRecord(parsed) &&
      typeof parsed.date === "string" &&
      isRecord(parsed.counts) &&
      !Array.isArray(parsed.counts) &&
      Object.values(parsed.counts).every(
        (count) => Number.isInteger(count) && (count as number) >= 0,
      );
    const usage = isValid ? (parsed as DailyUsage) : empty;

    return usage;
  } catch {
    return empty;
  }
}

function formatLocalDate(now: number): string {
  const moment = new Date(now);
  const month = String(moment.getMonth() + 1).padStart(DATE_PART_LENGTH, "0");
  const day = String(moment.getDate()).padStart(DATE_PART_LENGTH, "0");
  const localDate = `${moment.getFullYear()}-${month}-${day}`;

  return localDate;
}

export type { Reservation, UsageCounter };
export { createUsageCounter };
