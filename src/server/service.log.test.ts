import fileSystem from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { REDACTED_MARK } from "./secret.redact.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import { createServiceLog, LOG_FILE_NAME, PREVIOUS_LOG_FILE_NAME } from "./service.log.ts";

const SAMPLE_KEY = "gsk_live_0123456789abcdef";
const FIXED_TIME = new Date("2026-11-26T10:00:00.000Z");

let directory: string;

beforeEach(async () => {
  directory = await createScratchFolder("log");
});

afterEach(async () => {
  await removeScratchFolder(directory);
});

function readLogFile(name: string): Promise<string> {
  const text = fileSystem.readFile(path.join(directory, name), "utf8");

  return text;
}

describe("service log", () => {
  it("writes one JSON line per event with its time", async () => {
    const log = createServiceLog({ directory, readSecrets: async () => [], now: () => FIXED_TIME });

    await log.write("service.start", "listening on http://127.0.0.1:4180");
    const text = await readLogFile(LOG_FILE_NAME);

    const expected = {
      time: FIXED_TIME.toISOString(),
      event: "service.start",
      message: "listening on http://127.0.0.1:4180",
    };
    const actual = JSON.parse(text.trimEnd());

    expect(actual).toEqual(expected);
  });

  it("redacts a saved key and an echoed piece of it", async () => {
    const log = createServiceLog({ directory, readSecrets: async () => [SAMPLE_KEY] });

    await log.write("request.error", `upstream said: invalid key ${SAMPLE_KEY}`);
    await log.write("request.error", `upstream said: key ending ${SAMPLE_KEY.slice(-10)}`);
    const text = await readLogFile(LOG_FILE_NAME);

    const expectedMarkCount = 2;
    const actualMarkCount = text.split(REDACTED_MARK).length - 1;
    const actualHasKeyPiece = text.includes(SAMPLE_KEY.slice(-8));

    expect(actualMarkCount).toBe(expectedMarkCount);
    expect(actualHasKeyPiece).toBe(false);
  });

  it("moves the log to one previous copy when a line would pass the limit", async () => {
    const limitBytes = 200;
    const log = createServiceLog({ directory, readSecrets: async () => [], limitBytes });

    await log.write("service.start", "first run");
    await log.write("service.stop", "x".repeat(150));
    await log.write("service.start", "third run");
    const current = await readLogFile(LOG_FILE_NAME);
    const previous = await readLogFile(PREVIOUS_LOG_FILE_NAME);
    const files = await fileSystem.readdir(directory);

    const expectedFiles = [LOG_FILE_NAME, PREVIOUS_LOG_FILE_NAME];
    const actualCurrentHasThird = current.includes("third run");
    const actualPreviousHasFirst = previous.includes("first run");
    const actualFiles = files.toSorted();

    expect(actualCurrentHasThird).toBe(true);
    expect(actualPreviousHasFirst).toBe(false);
    expect(actualFiles).toEqual(expectedFiles);
  });

  it("keeps writing when the keys cannot be read", async () => {
    const log = createServiceLog({
      directory,
      readSecrets: () => Promise.reject(new Error("vault locked")),
    });

    await log.write("service.start", "started");
    const text = await readLogFile(LOG_FILE_NAME);

    const expectedMessage = "started";
    const actualMessage = JSON.parse(text.trimEnd()).message;

    expect(actualMessage).toBe(expectedMessage);
  });
});
