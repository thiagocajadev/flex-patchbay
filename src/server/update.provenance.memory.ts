import type { ServiceLog } from "./service.log.ts";
import type { ProvenanceCheck, ProvenanceVerdict } from "./update.provenance.ts";

type ProvenanceMemory = {
  check: (version: string) => Promise<ProvenanceCheck>;
  readSoon: (version: string) => Promise<ProvenanceVerdict | undefined>;
  read: (version: string) => ProvenanceVerdict | undefined;
};

type MemoryPlace = {
  verify: (version: string) => Promise<ProvenanceCheck>;
  log: ServiceLog;
  verdicts: Map<string, ProvenanceCheck>;
  running: Map<string, Promise<ProvenanceCheck>>;
};

// why: the CLI waits 45 s for its answer and npm view may take 30 s of it, so a slow check answers without its verdict and goes on in the background
const ANSWER_WAIT_MS = 10_000;

// why: one check per version at a time, since each installs the version into a throwaway folder; a verdict is kept for the life of this proxy, except "unchecked", which the next ask tries again
function createProvenanceMemory(
  verify: (version: string) => Promise<ProvenanceCheck>,
  log: ServiceLog,
): ProvenanceMemory {
  const place: MemoryPlace = { verify, log, verdicts: new Map(), running: new Map() };
  const memory: ProvenanceMemory = {
    check: (version) => checkVersion(place, version),
    readSoon: (version) => readSoon(place, version),
    read: (version) => place.verdicts.get(version)?.verdict,
  };

  return memory;
}

async function checkVersion(place: MemoryPlace, version: string): Promise<ProvenanceCheck> {
  const known = place.verdicts.get(version);

  if (known !== undefined && known.verdict !== "unchecked") {
    return known;
  }

  const running = place.running.get(version) ?? startCheck(place, version);
  const check = await running;

  return check;
}

function startCheck(place: MemoryPlace, version: string): Promise<ProvenanceCheck> {
  const running = place
    .verify(version)
    .catch((error: unknown) => composeUnchecked(String(error)))
    .then(async (check) => {
      await remember(place, version, check);

      return check;
    });

  place.running.set(version, running);

  return running;
}

function composeUnchecked(reason: string): ProvenanceCheck {
  const check: ProvenanceCheck = { verdict: "unchecked", reason };

  return check;
}

async function remember(place: MemoryPlace, version: string, check: ProvenanceCheck) {
  const note = check.verdict === "verified" ? "" : "; automatic updates do not install it";

  place.running.delete(version);
  place.verdicts.set(version, check);
  await place.log.write(
    "update.check",
    `flex-patchbay ${version} provenance: ${check.verdict} (${check.reason})${note}`,
  );
}

async function readSoon(
  place: MemoryPlace,
  version: string,
): Promise<ProvenanceVerdict | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ANSWER_WAIT_MS);
    timer.unref();
  });
  const check = await Promise.race([checkVersion(place, version), late]);

  clearTimeout(timer);
  const verdict = check?.verdict;

  return verdict;
}

export type { ProvenanceMemory };
export { createProvenanceMemory };
