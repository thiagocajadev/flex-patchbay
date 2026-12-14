import fileSystem from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommandRunner } from "./autostart.contract.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import {
  composeInstallCommand,
  installExactVersion,
  maskRegistryCredentials,
  readInstalledVersion,
} from "./update.install.ts";
import { createUpdateRecord } from "./update.record.ts";

let folder = "";

beforeEach(async () => {
  folder = await createScratchFolder("update");
});

afterEach(async () => {
  await removeScratchFolder(folder);
});

function recordCommands() {
  const commands: string[] = [];
  const runner: CommandRunner = async (file) => {
    commands.push(file);

    return { stdout: "", stderr: "" };
  };

  return { commands, runner };
}

describe("composeInstallCommand", () => {
  it("installs the exact version without scripts", () => {
    const actual = composeInstallCommand("0.18.0");

    const expected = "npm install -g flex-patchbay@0.18.0 --ignore-scripts";

    expect(actual).toBe(expected);
  });

  it.each(["latest", "^0.18.0", "0.18.0-rc.1", "0.18.0 & calc", "0.18.0\nnpm uninstall -g x"])(
    "refuses %j",
    (version) => {
      const actual = composeInstallCommand(version);

      expect(actual).toBeUndefined();
    },
  );
});

describe("installExactVersion", () => {
  it("runs one install for a plain version", async () => {
    const { commands, runner } = recordCommands();

    const actual = await installExactVersion(runner, "0.18.0");

    const expectedCommands = ["npm install -g flex-patchbay@0.18.0 --ignore-scripts"];

    expect(actual).toEqual({ isOk: true });
    expect(commands).toEqual(expectedCommands);
  });

  it("refuses a malformed version before any command runs", async () => {
    const { commands, runner } = recordCommands();

    const actual = await installExactVersion(runner, "0.18.0 && del /q *");

    expect(actual.isOk).toBe(false);
    expect(commands).toEqual([]);
  });

  it("reports npm's first error line when the install fails", async () => {
    const runner: CommandRunner = async () => {
      throw Object.assign(new Error("Command failed"), {
        stderr: "npm error code E404\nnpm error 404 Not Found",
      });
    };

    const actual = await installExactVersion(runner, "0.18.0");

    const expected = {
      isOk: false,
      reason: "npm install flex-patchbay@0.18.0 failed: npm error code E404",
    };

    expect(actual).toEqual(expected);
  });
});

describe("maskRegistryCredentials", () => {
  it.each([
    [
      "npm error 401 GET https://user:secret@registry.example/flex-patchbay",
      "https://***@registry.example",
    ],
    ["//registry.example/:_authToken=abc123 is invalid", "_authToken=*** is"],
    ["_auth=dXNlcjpwYXNz", "_auth=***"],
    ["authorization: Bearer abc.def", "Bearer ***"],
    ["token npm_abcdefghijklmnopqrstuvwxyz0123456789 revoked", "token *** revoked"],
  ])("masks %j", (text, expected) => {
    const actual = maskRegistryCredentials(text);

    expect(actual).toContain(expected);
  });
});

describe("readInstalledVersion", () => {
  it("reads the version of the package in a folder, or nothing", async () => {
    await fileSystem.writeFile(
      path.join(folder, "package.json"),
      JSON.stringify({ name: "flex-patchbay", version: "0.18.0" }),
    );

    const actual = await readInstalledVersion(folder);
    const actualMissing = await readInstalledVersion(path.join(folder, "nowhere"));

    expect(actual).toBe("0.18.0");
    expect(actualMissing).toBeUndefined();
  });
});

describe("update record", () => {
  it("remembers a failed version, reads it back and clears it", async () => {
    const record = createUpdateRecord(folder);
    const failure = { version: "0.18.0", at: "2026-12-13T12:00:00.000Z", reason: "did not start" };

    const actualBefore = await record.readFailure();
    await record.rememberFailure(failure);
    const actualRemembered = await record.readFailure();
    await record.clearFailure();
    const actualCleared = await record.readFailure();

    expect(actualBefore).toBeUndefined();
    expect(actualRemembered).toEqual(failure);
    expect(actualCleared).toBeUndefined();
  });

  it("keeps a stop notice when the failure clears, and the failure when the notice is dismissed", async () => {
    const record = createUpdateRecord(folder);
    const failure = { version: "0.18.0", at: "2026-12-13T12:00:00.000Z", reason: "did not start" };
    const stopped = {
      ...failure,
      fix: `run "npm i -g flex-patchbay@0.17.1", then "flex-patchbay"`,
    };

    await record.rememberFailure(failure);
    await record.rememberStopped(stopped);
    await record.clearFailure();
    const actualStopped = await record.readStopped();
    await record.rememberFailure(failure);
    await record.clearStopped();
    const actualFailure = await record.readFailure();
    const actualNotice = await record.readStopped();
    await record.clearFailure();
    const actualFiles = await fileSystem.readdir(folder);

    expect(actualStopped).toEqual(stopped);
    expect(actualFailure).toEqual(failure);
    expect(actualNotice).toBeUndefined();
    expect(actualFiles).not.toContain("update-state.json");
  });

  it("keeps both entries when a failure and a stop are written at once", async () => {
    const record = createUpdateRecord(folder);
    const failure = { version: "0.18.0", at: "2026-12-13T12:00:00.000Z", reason: "did not start" };
    const stopped = { ...failure, fix: "run npm i -g flex-patchbay@0.17.1" };

    await Promise.all([record.rememberFailure(failure), record.rememberStopped(stopped)]);
    const actualFailure = await record.readFailure();
    const actualStopped = await record.readStopped();

    expect(actualFailure).toEqual(failure);
    expect(actualStopped).toEqual(stopped);
  });

  it("ignores a file that is not shaped as a failure", async () => {
    await fileSystem.writeFile(
      path.join(folder, "update-state.json"),
      JSON.stringify({ failed: { version: 18 } }),
    );

    const actual = await createUpdateRecord(folder).readFailure();

    expect(actual).toBeUndefined();
  });
});
