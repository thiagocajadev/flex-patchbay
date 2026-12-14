import type { InstallKind } from "./install.detect.ts";
import type { ServiceLog } from "./service.log.ts";
import type { ServiceMode } from "./service.pid.ts";
import type { SettingsResult } from "./settings.contract.ts";
import type { UpdateChoiceChange, UpdateChoicesStore, UpdateOffer } from "./update.choices.ts";
import { IDLE_LIMIT_MINUTES, waitForIdle } from "./update.idle.ts";
import {
  composeLatestFacts,
  computeSoakEnd,
  describeUpdate,
  findUpdateBlock,
  judgeAutomaticUpdate,
  judgeManualUpdate,
  type LatestFacts,
  type PublishedVersion,
  SOAK_HOURS,
  type UpdatePhase,
  type UpdateReason,
  type UpdateState,
  type UpdateVerdict,
} from "./update.policy.ts";
import { createProvenanceMemory, type ProvenanceMemory } from "./update.provenance.memory.ts";
import type { ProvenanceCheck, ProvenanceVerdict } from "./update.provenance.ts";
import type { StoppedUpdate, UpdateRecord } from "./update.record.ts";
import type { RegistryAnswer } from "./update.registry.ts";

type UpdateFacts = {
  current: string;
  latest?: LatestFacts;
  soakHours: number;
  state: UpdateState;
  reason?: UpdateReason;
  isAutomatic: boolean;
  isCheckOn: boolean;
  offer: UpdateOffer;
  checkedAt?: string;
  stopped?: StoppedUpdate;
};

type UpdateRefusal = "none" | "under-way" | "unavailable" | "registry";

type UpdateStart =
  | { isOk: true; version: string; provenance?: ProvenanceVerdict }
  | { isOk: false; refusal: UpdateRefusal };

type UpdateService = {
  read: () => Promise<UpdateFacts>;
  apply: () => Promise<UpdateStart>;
  saveChoices: (change: UpdateChoiceChange) => Promise<SettingsResult<UpdateFacts>>;
  answerOffer: () => Promise<SettingsResult<UpdateFacts>>;
  dismissStopped: () => Promise<SettingsResult<UpdateFacts>>;
  start: () => void;
  stop: () => void;
};

type UpdateServiceOptions = {
  version: string;
  mode: ServiceMode;
  findInstall: () => Promise<InstallKind>;
  choices: UpdateChoicesStore;
  record: UpdateRecord;
  findLatest: () => Promise<RegistryAnswer>;
  verifyProvenance: (version: string) => Promise<ProvenanceCheck>;
  countInFlight: () => number;
  // why: true when the update process took over; false when it did not start and this proxy listens again
  handOff: (version: string) => Promise<boolean>;
  log: ServiceLog;
  onLatestChange?: (available: string | undefined) => void;
  now?: () => Date;
};

type Trigger = "manual" | "automatic";

type Memory = {
  latest: PublishedVersion | undefined;
  checkedAt: string | undefined;
  phase: UpdatePhase;
  isStarting: boolean;
  isStopped: boolean;
  soakTimer: NodeJS.Timeout | undefined;
  isRegistryDown: boolean;
  timers: Set<NodeJS.Timeout>;
  provenance: ProvenanceMemory;
};

const FIRST_CHECK_MS = 60_000;
const AFTER_FAILURE_CHECK_MS = 1000;
const CHECK_EVERY_MS = 24 * 60 * 60_000;
const IDLE_POLL_MS = 1000;

// why: the proxy learns of a new version, tells the person and installs only on a click, or on its own when they opted in (feat: updates SPEC)
function createUpdateService(options: UpdateServiceOptions): UpdateService {
  const now = options.now ?? (() => new Date());
  const memory: Memory = {
    latest: undefined,
    checkedAt: undefined,
    phase: "idle",
    isStarting: false,
    isStopped: false,
    soakTimer: undefined,
    isRegistryDown: false,
    timers: new Set(),
    provenance: createProvenanceMemory(options.verifyProvenance, options.log),
  };
  const place: UpdatePlace = { options, memory, now };

  const read = () => readUpdateFacts(place);
  const apply = () => beginUpdate(place, "manual");
  const saveChoices = async (change: UpdateChoiceChange) => {
    const saved = await options.choices.save(change);

    if (saved.isOk) {
      await options.log.write(
        "update.change",
        `update choices saved from the page: ${JSON.stringify(change)}`,
      );
    }

    // why: turning automatic on after the banner should not wait a day for a version already past its 72 h
    if (saved.isOk && (change.check === true || change.automatic === true)) {
      void checkRegistry(place);
    }

    const answer = await answerWithFacts(place, saved);

    return answer;
  };
  const answerOffer = async () => {
    const answered = await options.choices.answerOffer();
    const answer = await answerWithFacts(place, answered);

    return answer;
  };
  const dismissStopped = async () => {
    const cleared = await options.record.clearStopped();
    const answer = await answerWithFacts(place, cleared);

    return answer;
  };
  const start = () => {
    void scheduleFirstCheck(place);
  };
  const stop = () => {
    memory.isStopped = true;
    clearSoakTimer(memory);

    for (const timer of memory.timers) {
      clearTimeout(timer);
    }

    memory.timers.clear();
  };
  const service: UpdateService = {
    read,
    apply,
    saveChoices,
    answerOffer,
    dismissStopped,
    start,
    stop,
  };

  return service;
}

type UpdatePlace = { options: UpdateServiceOptions; memory: Memory; now: () => Date };

async function readUpdateFacts(place: UpdatePlace): Promise<UpdateFacts> {
  const { options, memory } = place;
  const [choices, failed, stopped, blocked] = await Promise.all([
    options.choices.read(),
    options.record.readFailure(),
    options.record.readStopped(),
    findUpdateBlock(options.mode, options.findInstall),
  ]);
  const latest = memory.latest;
  const provenance = latest === undefined ? undefined : memory.provenance.read(latest.version);
  const status = describeUpdate({
    current: options.version,
    latest,
    failed,
    isAutomatic: choices.isAutomatic,
    blocked,
    phase: memory.phase,
    now: place.now(),
    provenance,
  });
  const facts: UpdateFacts = {
    current: options.version,
    ...(latest === undefined ? {} : { latest: composeLatestFacts(latest, provenance) }),
    soakHours: SOAK_HOURS,
    ...status,
    isAutomatic: choices.isAutomatic,
    isCheckOn: choices.isCheckOn,
    offer: choices.offer,
    ...(memory.checkedAt === undefined ? {} : { checkedAt: memory.checkedAt }),
    ...(stopped === undefined ? {} : { stopped }),
  };

  return facts;
}

async function answerWithFacts(
  place: UpdatePlace,
  written: SettingsResult<undefined>,
): Promise<SettingsResult<UpdateFacts>> {
  if (!written.isOk) {
    return written;
  }

  const facts = await readUpdateFacts(place);
  const answer: SettingsResult<UpdateFacts> = { isOk: true, value: facts };

  return answer;
}

// why: a proxy that an update just rolled back to would otherwise call itself the latest version for a minute; with a failure on record the first check runs at once
async function scheduleFirstCheck(place: UpdatePlace): Promise<void> {
  const failed = await place.options.record.readFailure();
  const isAfterFailure = failed !== undefined && failed.version !== place.options.version;

  scheduleCheck(place, isAfterFailure ? AFTER_FAILURE_CHECK_MS : FIRST_CHECK_MS);
}

function scheduleCheck(place: UpdatePlace, delayMs: number): void {
  const { memory } = place;
  const timer = setTimeout(() => {
    memory.timers.delete(timer);
    void checkAndSchedule(place);
  }, delayMs);

  timer.unref();
  memory.timers.add(timer);
}

// why: one soak check at a time and no daily chain of its own, so the daily checks never multiply on a proxy that runs for weeks
function scheduleSoakCheck(place: UpdatePlace, delayMs: number): void {
  const { memory } = place;

  clearSoakTimer(memory);
  memory.soakTimer = setTimeout(() => {
    memory.soakTimer = undefined;
    void checkRegistry(place);
  }, delayMs);
  memory.soakTimer.unref();
}

function clearSoakTimer(memory: Memory): void {
  if (memory.soakTimer !== undefined) {
    clearTimeout(memory.soakTimer);
    memory.soakTimer = undefined;
  }
}

async function checkAndSchedule(place: UpdatePlace): Promise<void> {
  await checkRegistry(place);
  scheduleCheck(place, CHECK_EVERY_MS);
}

async function checkRegistry(place: UpdatePlace): Promise<void> {
  const choices = await place.options.choices.read();

  if (!choices.isCheckOn) {
    return;
  }

  const latest = await refreshLatest(place);

  if (latest !== undefined && choices.isAutomatic) {
    await considerAutomatic(place, latest);
  }
}

async function refreshLatest(place: UpdatePlace): Promise<PublishedVersion | undefined> {
  const { options, memory } = place;
  const answer = await options.findLatest();

  if (!answer.isOk) {
    await noteRegistryDown(place, answer.reason);
    return undefined;
  }

  const previous = memory.latest?.version;

  memory.isRegistryDown = false;
  memory.latest = answer.latest;
  memory.checkedAt = place.now().toISOString();
  await noteLatest(place, previous);
  startProvenanceCheck(place, answer.latest);

  return answer.latest;
}

// why: the page shows the verdict before anyone clicks, so every check of a newer version starts it; a remembered verdict answers at once, and an "unchecked" one is tried again
function startProvenanceCheck(place: UpdatePlace, latest: PublishedVersion): void {
  const isNewer = judgeManualUpdate(place.options.version, latest).isAllowed;

  if (isNewer) {
    void place.memory.provenance.check(latest.version);
  }
}

// why: a registry that does not answer keeps the last known state, and the log gets one line until it answers again (SPEC "quiet log")
async function noteRegistryDown(place: UpdatePlace, reason: string): Promise<void> {
  if (place.memory.isRegistryDown) {
    return;
  }

  place.memory.isRegistryDown = true;
  await place.options.log.write("update.check", `the update check failed: ${reason}`);
}

async function noteLatest(place: UpdatePlace, previous: string | undefined): Promise<void> {
  const { options, memory } = place;
  const latest = memory.latest;

  if (latest === undefined || latest.version === previous) {
    return;
  }

  const isNewer = judgeManualUpdate(options.version, latest).isAllowed;
  const available = isNewer ? latest.version : undefined;

  const message = isNewer
    ? `flex-patchbay ${latest.version} is available (published ${latest.publishedAt})`
    : `flex-patchbay ${options.version} is the latest version`;

  options.onLatestChange?.(available);
  await options.log.write("update.check", message);
}

// why: under 72 h the check comes back when the soak ends, so an eligible version does not wait for the next daily check
async function considerAutomatic(place: UpdatePlace, latest: PublishedVersion): Promise<void> {
  const verdict = await judgeAutomatic(place, latest);

  if (verdict.isAllowed) {
    await beginUpdate(place, "automatic");
    return;
  }

  const untilSoakEnd = computeSoakEnd(latest).getTime() - place.now().getTime();

  // why: a soak that ends after the next daily check is the daily check's to catch
  if (verdict.reason === "soak" && untilSoakEnd < CHECK_EVERY_MS) {
    scheduleSoakCheck(place, untilSoakEnd + IDLE_POLL_MS);
  }
}

// why: the tray, the page and the daily check can ask at the same moment, and the registry call takes time, so the claim is taken before the first await
async function beginUpdate(place: UpdatePlace, trigger: Trigger): Promise<UpdateStart> {
  const { memory } = place;

  if (memory.phase !== "idle" || memory.isStarting) {
    return refuse("under-way");
  }

  memory.isStarting = true;

  try {
    const started = await claimUpdate(place, trigger);

    return started;
  } finally {
    memory.isStarting = false;
  }
}

async function claimUpdate(place: UpdatePlace, trigger: Trigger): Promise<UpdateStart> {
  const { options, memory } = place;

  if ((await findUpdateBlock(options.mode, options.findInstall)) !== undefined) {
    return refuse("unavailable");
  }

  // why: a click asks the registry again, so a proxy started a moment ago, or one whose check is off, still finds the version, and one deprecated since the last check is not installed
  // why: a registry that did not answer a moment ago would leave the port closed through minutes of npm retries, so nothing starts until it answers (live test E2)
  if (trigger === "manual" && (await refreshLatest(place)) === undefined) {
    return refuse("registry");
  }

  const latest = memory.latest;
  const verdict = latest === undefined ? undefined : await judgeTrigger(place, latest, trigger);

  if (latest === undefined || verdict?.isAllowed !== true) {
    return refuse("none");
  }

  const provenance = await memory.provenance.readSoon(latest.version);

  memory.phase = "waiting-idle";
  void switchWhenIdle(place, latest.version, trigger);
  const started: UpdateStart = {
    isOk: true,
    version: latest.version,
    ...(provenance === undefined ? {} : { provenance }),
  };

  return started;
}

async function judgeTrigger(
  place: UpdatePlace,
  latest: PublishedVersion,
  trigger: Trigger,
): Promise<UpdateVerdict> {
  const { version } = place.options;

  if (trigger === "manual") {
    return judgeManualUpdate(version, latest);
  }

  const verdict = await judgeAutomatic(place, latest);

  return verdict;
}

// why: provenance is checked only for a version this proxy would install, since the check installs it into a throwaway folder
async function judgeAutomatic(
  place: UpdatePlace,
  latest: PublishedVersion,
): Promise<UpdateVerdict> {
  const { options } = place;
  const manual = judgeManualUpdate(options.version, latest);

  if (!manual.isAllowed) {
    return manual;
  }

  const [failed, provenance] = await Promise.all([
    options.record.readFailure(),
    place.memory.provenance.check(latest.version),
  ]);
  const verdict = judgeAutomaticUpdate(
    { current: options.version, failed, now: place.now(), provenance: provenance.verdict },
    latest,
  );

  return verdict;
}

function refuse(refusal: UpdateRefusal): UpdateStart {
  const refused: UpdateStart = { isOk: false, refusal };

  return refused;
}

// why: the port stays closed while npm installs, so the switch waits until no harness request is in flight (SPEC)
async function switchWhenIdle(
  place: UpdatePlace,
  version: string,
  trigger: Trigger,
): Promise<void> {
  const { options, memory } = place;

  await options.log.write(
    "update.apply",
    `${trigger} update to ${version}: waiting for ${options.countInFlight()} request(s) in flight`,
  );
  const provenance = await memory.provenance.check(version);

  if (trigger === "manual" && provenance.verdict !== "verified") {
    await options.log.write(
      "update.apply",
      `${trigger} update to ${version} goes ahead as asked; its provenance is ${provenance.verdict}`,
    );
  }

  const isIdle = await waitForIdle(options.countInFlight);

  if (!isIdle) {
    await options.log.write(
      "update.apply",
      `requests still in flight after ${IDLE_LIMIT_MINUTES} min; updating anyway`,
    );
  }

  // why: a stop that arrived while the update waited ends the process anyway, so nothing is handed off and no failure is logged
  if (memory.isStopped) {
    memory.phase = "idle";
    return;
  }

  memory.phase = "installing";
  const isHandedOff = await options.handOff(version).catch(() => false);

  if (!isHandedOff && !memory.isStopped) {
    memory.phase = "idle";
    await options.log.write(
      "update.failed",
      `the update process for ${version} did not start; this proxy keeps running`,
    );
  }
}

export type { UpdateFacts, UpdateRefusal, UpdateService, UpdateServiceOptions, UpdateStart };
export { createUpdateService };
