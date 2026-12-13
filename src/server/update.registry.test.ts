import { describe, expect, it } from "vitest";
import type { CommandRunner } from "./autostart.contract.ts";
import { findLatestVersion, readRegistryAnswer, VIEW_COMMAND } from "./update.registry.ts";

const LATEST_ANSWER = JSON.stringify({
  version: "0.17.0",
  time: {
    created: "2026-11-28T15:47:33.777Z",
    "0.16.0": "2026-11-28T21:36:20.906Z",
    "0.17.0": "2026-12-11T03:36:14.218Z",
  },
});

describe("findLatestVersion", () => {
  it("asks npm with a fixed command line through the shell", async () => {
    const calls: { file: string; args: readonly string[]; shell?: boolean }[] = [];
    const runner: CommandRunner = async (file, args, options) => {
      calls.push({ file, args, shell: options?.shell });

      return { stdout: LATEST_ANSWER, stderr: "" };
    };

    const actual = await findLatestVersion(runner);

    const expected = {
      isOk: true,
      latest: { version: "0.17.0", publishedAt: "2026-12-11T03:36:14.218Z", isDeprecated: false },
    };
    const expectedCalls = [{ file: VIEW_COMMAND, args: [], shell: true }];

    expect(actual).toEqual(expected);
    expect(calls).toEqual(expectedCalls);
  });

  it("returns a reason when npm fails or times out", async () => {
    const runner: CommandRunner = async () => {
      throw Object.assign(new Error("Command failed"), {
        stderr: "npm error code ENOTFOUND\nnpm error network request failed",
      });
    };

    const actual = await findLatestVersion(runner);

    const expected = { isOk: false, reason: "npm view did not answer: npm error code ENOTFOUND" };

    expect(actual).toEqual(expected);
  });
});

describe("findLatestVersion timeout", () => {
  it("says how long it waited when npm is killed for taking too long", async () => {
    const runner: CommandRunner = async () => {
      throw Object.assign(new Error("Command failed: npm view flex-patchbay\n"), { killed: true });
    };

    const actual = await findLatestVersion(runner);

    const expected = { isOk: false, reason: "npm view did not answer: no answer within 30 s" };

    expect(actual).toEqual(expected);
  });
});

describe("readRegistryAnswer", () => {
  it("marks a deprecated version", () => {
    const text = JSON.stringify({
      version: "0.13.0",
      time: { "0.13.0": "2026-11-28T15:49:40.501Z" },
      deprecated: "Superseded by 0.17.0.",
    });

    const actual = readRegistryAnswer(text);

    const expected = {
      isOk: true,
      latest: { version: "0.13.0", publishedAt: "2026-11-28T15:49:40.501Z", isDeprecated: true },
    };

    expect(actual).toEqual(expected);
  });

  it.each([
    ["not JSON", "npm warn something"],
    ["no publish time for the version", JSON.stringify({ version: "0.18.0", time: {} })],
    [
      "a publish time that is not a date",
      JSON.stringify({ version: "0.18.0", time: { "0.18.0": "soon" } }),
    ],
    ["no version", JSON.stringify({ time: {} })],
  ])("refuses an answer with %s", (_label, text) => {
    const actual = readRegistryAnswer(text);

    expect(actual.isOk).toBe(false);
  });
});
