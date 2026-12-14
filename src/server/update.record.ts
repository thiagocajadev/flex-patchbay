import fileSystem from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./file.write.ts";
import { isRecord } from "./inbound.contract.ts";
import { parseJson } from "./json.read.ts";
import type { SettingsResult } from "./settings.contract.ts";
import type { FailedUpdate } from "./update.policy.ts";

type StoppedUpdate = { at: string; version: string; reason: string; fix: string };

type UpdateRecordState = { failed?: FailedUpdate; stopped?: StoppedUpdate };

type UpdateRecord = {
  readFailure: () => Promise<FailedUpdate | undefined>;
  rememberFailure: (failure: FailedUpdate) => Promise<SettingsResult<undefined>>;
  clearFailure: () => Promise<SettingsResult<undefined>>;
  readStopped: () => Promise<StoppedUpdate | undefined>;
  rememberStopped: (stopped: StoppedUpdate) => Promise<SettingsResult<undefined>>;
  clearStopped: () => Promise<SettingsResult<undefined>>;
};

// why: state the update process leaves for the proxy it starts, not a choice of the person, so it stays out of choices.json; plain JSON, no secret
const RECORD_FILE = "update-state.json";

// why: automatic mode must not install and roll back the same broken version after every check, so the failure outlives the processes (plan decision 4); a stop outlives them so the next proxy can say it happened (SPEC wave D)
function createUpdateRecord(directory: string): UpdateRecord {
  const file = path.join(directory, RECORD_FILE);
  const readState = () => readRecordState(file);
  let writes: Promise<unknown> = Promise.resolve();
  // why: each write reads the file and keeps the other entry, so two writes at once in one process would lose one; they run one after another
  const change = (next: (state: UpdateRecordState) => UpdateRecordState) => {
    const written = writes.then(() => writeRecordState(file, next));

    writes = written.catch(() => undefined);

    return written;
  };

  const readFailure = async () => (await readState()).failed;
  const rememberFailure = (failure: FailedUpdate) =>
    change((state) => ({ ...state, failed: failure }));
  const clearFailure = () => change(({ failed: _cleared, ...rest }) => rest);
  const readStopped = async () => (await readState()).stopped;
  const rememberStopped = (stopped: StoppedUpdate) => change((state) => ({ ...state, stopped }));
  const clearStopped = () => change(({ stopped: _dismissed, ...rest }) => rest);
  const record: UpdateRecord = {
    readFailure,
    rememberFailure,
    clearFailure,
    readStopped,
    rememberStopped,
    clearStopped,
  };

  return record;
}

async function readRecordState(file: string): Promise<UpdateRecordState> {
  const text = await fileSystem.readFile(file, "utf8").catch(() => "");
  const parsed = parseJson(text);
  const failed = readFailedUpdate(isRecord(parsed) ? parsed.failed : undefined);
  const stopped = readStoppedUpdate(isRecord(parsed) ? parsed.stopped : undefined);
  const state: UpdateRecordState = {
    ...(failed === undefined ? {} : { failed }),
    ...(stopped === undefined ? {} : { stopped }),
  };

  return state;
}

// why: a cleared failure must not erase a stop notice the person has not dismissed, nor the reverse, so each write keeps the other entry; an empty state leaves no file behind
async function writeRecordState(
  file: string,
  next: (state: UpdateRecordState) => UpdateRecordState,
): Promise<SettingsResult<undefined>> {
  const state = next(await readRecordState(file));

  if (state.failed === undefined && state.stopped === undefined) {
    await fileSystem.rm(file, { force: true });
    const cleared: SettingsResult<undefined> = { isOk: true, value: undefined };

    return cleared;
  }

  const written = await writeAtomic(file, `${JSON.stringify(state, null, 2)}\n`);

  return written;
}

function readFailedUpdate(failed: unknown): FailedUpdate | undefined {
  if (!isRecord(failed)) {
    return undefined;
  }

  const { version, at, reason } = failed;
  const isShaped =
    typeof version === "string" && typeof at === "string" && typeof reason === "string";
  const failure: FailedUpdate | undefined = isShaped ? { version, at, reason } : undefined;

  return failure;
}

function readStoppedUpdate(stopped: unknown): StoppedUpdate | undefined {
  if (!isRecord(stopped)) {
    return undefined;
  }

  const { at, version, reason, fix } = stopped;
  const isShaped =
    typeof at === "string" &&
    typeof version === "string" &&
    typeof reason === "string" &&
    typeof fix === "string";
  const notice: StoppedUpdate | undefined = isShaped ? { at, version, reason, fix } : undefined;

  return notice;
}

export type { StoppedUpdate, UpdateRecord };
export { createUpdateRecord, RECORD_FILE };
