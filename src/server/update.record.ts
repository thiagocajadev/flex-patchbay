import fileSystem from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./file.write.ts";
import { isRecord } from "./inbound.contract.ts";
import { parseJson } from "./json.read.ts";
import type { SettingsResult } from "./settings.contract.ts";
import type { FailedUpdate } from "./update.policy.ts";

type UpdateRecord = {
  readFailure: () => Promise<FailedUpdate | undefined>;
  rememberFailure: (failure: FailedUpdate) => Promise<SettingsResult<undefined>>;
  clearFailure: () => Promise<SettingsResult<undefined>>;
};

// why: state the update process leaves for the proxy it starts, not a choice of the person, so it stays out of choices.json; plain JSON, no secret
const RECORD_FILE = "update-state.json";

// why: automatic mode must not install and roll back the same broken version after every check, so the failure outlives the processes (plan decision 4)
function createUpdateRecord(directory: string): UpdateRecord {
  const file = path.join(directory, RECORD_FILE);

  const readFailure = async (): Promise<FailedUpdate | undefined> => {
    const text = await fileSystem.readFile(file, "utf8").catch(() => "");
    const failure = readFailedUpdate(parseJson(text));

    return failure;
  };

  const rememberFailure = (failure: FailedUpdate) =>
    writeAtomic(file, `${JSON.stringify({ failed: failure }, null, 2)}\n`);

  const clearFailure = async (): Promise<SettingsResult<undefined>> => {
    await fileSystem.rm(file, { force: true });
    const cleared: SettingsResult<undefined> = { isOk: true, value: undefined };

    return cleared;
  };

  const record: UpdateRecord = { readFailure, rememberFailure, clearFailure };

  return record;
}

function readFailedUpdate(parsed: unknown): FailedUpdate | undefined {
  const failed = isRecord(parsed) ? parsed.failed : undefined;

  if (!isRecord(failed)) {
    return undefined;
  }

  const { version, at, reason } = failed;
  const isShaped =
    typeof version === "string" && typeof at === "string" && typeof reason === "string";
  const failure: FailedUpdate | undefined = isShaped ? { version, at, reason } : undefined;

  return failure;
}

export type { UpdateRecord };
export { createUpdateRecord, RECORD_FILE };
