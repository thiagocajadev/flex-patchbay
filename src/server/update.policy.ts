type PublishedVersion = { version: string; publishedAt: string; isDeprecated: boolean };

type FailedUpdate = { version: string; at: string; reason: string };

type UpdateState = "current" | "available" | "waiting" | "installing" | "failed" | "unavailable";

// why: codes, not sentences, so the page words each one in the person's language
type UpdateReason =
  | "soak"
  | "busy"
  | "major"
  | "failed-before"
  | "not-global"
  | "linked"
  | "foreground";

type UpdateVerdict = { isAllowed: true } | { isAllowed: false; reason?: UpdateReason };

type UpdatePhase = "idle" | "waiting-idle" | "installing";

type UpdateSituation = {
  current: string;
  latest: PublishedVersion | undefined;
  failed: FailedUpdate | undefined;
  isAutomatic: boolean;
  blocked: UpdateReason | undefined;
  phase: UpdatePhase;
  now: Date;
};

type UpdateStatus = { state: UpdateState; reason?: UpdateReason };

type VersionParts = readonly [number, number, number];

const STABLE_VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
const SOAK_HOURS = 72;
const MS_PER_HOUR = 3_600_000;

// why: one state for the page, the tray and the CLI; what the update is doing wins over what the registry says, and an install that cannot happen wins over both
function describeUpdate(situation: UpdateSituation): UpdateStatus {
  const { latest, phase } = situation;

  if (situation.blocked !== undefined) {
    const blocked: UpdateStatus = { state: "unavailable", reason: situation.blocked };

    return blocked;
  }

  if (phase !== "idle") {
    const working: UpdateStatus =
      phase === "installing" ? { state: "installing" } : { state: "waiting", reason: "busy" };

    return working;
  }

  if (latest === undefined || !judgeManualUpdate(situation.current, latest).isAllowed) {
    const current: UpdateStatus = { state: "current" };

    return current;
  }

  const status = describeAvailable(situation, latest);

  return status;
}

function describeAvailable(situation: UpdateSituation, latest: PublishedVersion): UpdateStatus {
  if (situation.failed?.version === latest.version) {
    const failed: UpdateStatus = { state: "failed" };

    return failed;
  }

  const automatic = judgeAutomaticUpdate(situation, latest);
  const isSoaking = situation.isAutomatic && !automatic.isAllowed && automatic.reason === "soak";
  const reason = automatic.isAllowed ? undefined : automatic.reason;
  const status: UpdateStatus = isSoaking
    ? { state: "waiting", reason: "soak" }
    : { state: "available", ...(reason === undefined ? {} : { reason }) };

  return status;
}

// why: "Update now" installs a newer stable version at once, whatever its age, and never a prerelease, a deprecated one or a downgrade (SPEC)
function judgeManualUpdate(current: string, latest: PublishedVersion): UpdateVerdict {
  const target = parseStableVersion(latest.version);
  const running = parseStableVersion(current);
  const isNewer =
    target !== undefined && running !== undefined && compareVersionParts(target, running) > 0;
  const verdict: UpdateVerdict =
    isNewer && !latest.isDeprecated ? { isAllowed: true } : { isAllowed: false };

  return verdict;
}

// why: automatic mode waits 72 h after publish, so a broken release is usually deprecated before anyone installs it, never crosses a major, and never retries a version that failed here (SPEC)
function judgeAutomaticUpdate(
  situation: Pick<UpdateSituation, "current" | "failed" | "now">,
  latest: PublishedVersion,
): UpdateVerdict {
  const manual = judgeManualUpdate(situation.current, latest);

  if (!manual.isAllowed) {
    return manual;
  }

  const reason = findAutomaticHold(situation, latest);
  const verdict: UpdateVerdict =
    reason === undefined ? { isAllowed: true } : { isAllowed: false, reason };

  return verdict;
}

function findAutomaticHold(
  situation: Pick<UpdateSituation, "current" | "failed" | "now">,
  latest: PublishedVersion,
): UpdateReason | undefined {
  const [targetMajor] = parseStableVersion(latest.version) ?? [0];
  const [runningMajor] = parseStableVersion(situation.current) ?? [0];

  if (targetMajor !== runningMajor) {
    return "major";
  }

  if (situation.failed?.version === latest.version) {
    return "failed-before";
  }

  const isSoaking = situation.now.getTime() < computeSoakEnd(latest).getTime();
  const hold: UpdateReason | undefined = isSoaking ? "soak" : undefined;

  return hold;
}

function computeSoakEnd(latest: PublishedVersion): Date {
  const publishedAt = Date.parse(latest.publishedAt);
  const soakEnd = new Date(publishedAt + SOAK_HOURS * MS_PER_HOUR);

  return soakEnd;
}

// why: the version enters an npm command line that Windows runs through a shell, so only plain digits and dots pass
function parseStableVersion(version: string): VersionParts | undefined {
  const match = STABLE_VERSION.exec(version);

  if (match === null) {
    return undefined;
  }

  const parts: VersionParts = [Number(match[1]), Number(match[2]), Number(match[3])];

  return parts;
}

function compareVersionParts(left: VersionParts, right: VersionParts): number {
  const difference = left
    .map((part, position) => part - (right[position] ?? 0))
    .find((step) => step !== 0);
  const order = difference ?? 0;

  return order;
}

export type {
  FailedUpdate,
  PublishedVersion,
  UpdatePhase,
  UpdateReason,
  UpdateSituation,
  UpdateState,
  UpdateStatus,
  UpdateVerdict,
};
export {
  computeSoakEnd,
  describeUpdate,
  judgeAutomaticUpdate,
  judgeManualUpdate,
  parseStableVersion,
};
