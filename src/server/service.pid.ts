import fileSystem from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./file.write.ts";
import { parseJson, readNumber, readString } from "./json.read.ts";
import type { SettingsResult } from "./settings.contract.ts";

type ServiceMode = "service" | "foreground";

type PidRecord = {
  pid: number;
  port: number;
  version: string;
  mode: ServiceMode;
  startedAt: string;
};

const PID_FILE_NAME = "proxy.pid";
const SERVICE_MODES: ReadonlySet<string> = new Set<ServiceMode>(["service", "foreground"]);

function pidFilePath(directory: string): string {
  const file = path.join(directory, PID_FILE_NAME);

  return file;
}

// why: a missing or damaged record means "no record"; the probe, not this file, decides whether a proxy answers
async function readPidRecord(directory: string): Promise<PidRecord | undefined> {
  const text = await fileSystem.readFile(pidFilePath(directory), "utf8").catch(() => undefined);
  const record = text === undefined ? undefined : parsePidRecord(text);

  return record;
}

function parsePidRecord(text: string): PidRecord | undefined {
  const parsed = parseJson(text);
  const pid = readNumber(parsed, ["pid"]);
  const port = readNumber(parsed, ["port"]);
  const version = readString(parsed, ["version"]);
  const mode = readString(parsed, ["mode"]);
  const startedAt = readString(parsed, ["startedAt"]);

  if (
    pid === undefined ||
    port === undefined ||
    !Number.isInteger(pid) ||
    !Number.isInteger(port) ||
    version === undefined ||
    startedAt === undefined ||
    !isServiceMode(mode)
  ) {
    return undefined;
  }

  const record: PidRecord = { pid, port, version, mode, startedAt };

  return record;
}

function isServiceMode(mode: string | undefined): mode is ServiceMode {
  const isKnown = mode !== undefined && SERVICE_MODES.has(mode);

  return isKnown;
}

async function writePidRecord(
  directory: string,
  record: PidRecord,
): Promise<SettingsResult<undefined>> {
  const written = await writeAtomic(pidFilePath(directory), `${JSON.stringify(record)}\n`);

  return written;
}

// why: a newer proxy may already have written its own record, so only the record naming this pid is removed
async function removePidRecord(directory: string, pid: number): Promise<void> {
  const record = await readPidRecord(directory);

  if (record === undefined || record.pid !== pid) {
    return;
  }

  await fileSystem.rm(pidFilePath(directory), { force: true });
}

export type { PidRecord, ServiceMode };
export { PID_FILE_NAME, pidFilePath, readPidRecord, removePidRecord, writePidRecord };
