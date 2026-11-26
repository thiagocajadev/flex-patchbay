import fileSystem from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import {
  type PidRecord,
  pidFilePath,
  readPidRecord,
  removePidRecord,
  writePidRecord,
} from "./service.pid.ts";

const SERVICE_RECORD: PidRecord = {
  pid: 4242,
  port: 4180,
  version: "0.9.0",
  mode: "service",
  startedAt: "2026-11-26T10:00:00.000Z",
};

let directory: string;

beforeEach(async () => {
  directory = await createScratchFolder("pid");
});

afterEach(async () => {
  await removeScratchFolder(directory);
});

describe("proxy.pid", () => {
  it("reads back the record it wrote", async () => {
    await writePidRecord(directory, SERVICE_RECORD);

    const expected = SERVICE_RECORD;
    const actual = await readPidRecord(directory);

    expect(actual).toEqual(expected);
  });

  it("reads a missing file as no record", async () => {
    const actual = await readPidRecord(directory);

    expect(actual).toBeUndefined();
  });

  it("reads a damaged or incomplete file as no record", async () => {
    await fileSystem.writeFile(pidFilePath(directory), "{ not json", "utf8");
    const actualDamaged = await readPidRecord(directory);
    await fileSystem.writeFile(pidFilePath(directory), JSON.stringify({ pid: 12 }), "utf8");
    const actualIncomplete = await readPidRecord(directory);
    await fileSystem.writeFile(
      pidFilePath(directory),
      JSON.stringify({ ...SERVICE_RECORD, mode: "daemon" }),
      "utf8",
    );
    const actualUnknownMode = await readPidRecord(directory);

    expect(actualDamaged).toBeUndefined();
    expect(actualIncomplete).toBeUndefined();
    expect(actualUnknownMode).toBeUndefined();
  });

  it("removes the record only when it names the given pid", async () => {
    await writePidRecord(directory, SERVICE_RECORD);

    await removePidRecord(directory, 9999);
    const actualAfterOtherPid = await readPidRecord(directory);
    await removePidRecord(directory, SERVICE_RECORD.pid);
    const actualAfterOwnPid = await readPidRecord(directory);

    expect(actualAfterOtherPid).toEqual(SERVICE_RECORD);
    expect(actualAfterOwnPid).toBeUndefined();
  });
});
