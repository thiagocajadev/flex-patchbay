import fileSystem from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommandRunner, ServiceLaunch } from "./autostart.contract.ts";
import { createAutostart } from "./autostart.select.ts";
import { composeRunCommand, createWindowsAutostart, RUN_KEY } from "./autostart.windows.ts";
import { detectInstall } from "./install.detect.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";

const LAUNCH: ServiceLaunch = {
  nodePath: "C:\\Program Files\\nodejs\\node.exe",
  cliFile:
    "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\flex-patchbay\\dist\\server\\cli.start.js",
  port: 4180,
};
const UNIX_LAUNCH: ServiceLaunch = {
  nodePath: "/usr/local/bin/node",
  cliFile: "/usr/local/lib/node_modules/flex-patchbay/dist/server/cli.start.js",
  port: 4180,
};

type RecordedCall = { file: string; args: readonly string[] };

function createRegistryRunner(hasEntry: boolean) {
  const calls: RecordedCall[] = [];
  let isPresent = hasEntry;
  const runner: CommandRunner = async (file, args) => {
    calls.push({ file, args });

    if (args[0] === "query" && !isPresent) {
      throw Object.assign(new Error("not found"), { stderr: "ERROR: value not found" });
    }

    isPresent = args[0] === "add" ? true : args[0] === "delete" ? false : isPresent;

    return { stdout: "", stderr: "" };
  };
  const recorder = { runner, calls };

  return recorder;
}

let folder: string;

beforeEach(async () => {
  folder = await createScratchFolder("autostart");
});

afterEach(async () => {
  await removeScratchFolder(folder);
});

describe("Windows autostart", () => {
  it("writes the Run value with conhost --headless and the service flag", async () => {
    const registry = createRegistryRunner(false);
    const autostart = createWindowsAutostart({
      runner: registry.runner,
      launch: LAUNCH,
      systemRoot: "C:\\Windows",
    });

    const actual = await autostart.enable();
    const actualAdd = registry.calls.find((call) => call.args[0] === "add");

    const expectedTool = "C:\\Windows\\System32\\reg.exe";
    const expectedCommand =
      'C:\\Windows\\System32\\conhost.exe --headless "C:\\Program Files\\nodejs\\node.exe" ' +
      `${LAUNCH.cliFile} --service --port 4180`;
    const expected = { isOk: true, value: { state: "on" } };

    expect(actual).toEqual(expected);
    expect(actualAdd?.file).toBe(expectedTool);
    expect(actualAdd?.args).toEqual([
      "add",
      RUN_KEY,
      "/v",
      "flex-patchbay",
      "/t",
      "REG_SZ",
      "/d",
      expectedCommand,
      "/f",
    ]);
  });

  it("reads on and off from the query exit, and disabling an absent value deletes nothing", async () => {
    const present = createRegistryRunner(true);
    const absent = createRegistryRunner(false);

    const actualOn = await createWindowsAutostart({
      runner: present.runner,
      launch: LAUNCH,
    }).read();
    const actualOff = await createWindowsAutostart({
      runner: absent.runner,
      launch: LAUNCH,
    }).read();
    const actualDisable = await createWindowsAutostart({
      runner: absent.runner,
      launch: LAUNCH,
    }).disable();
    const actualDeletes = absent.calls.filter((call) => call.args[0] === "delete");

    const expectedOn = { state: "on" };
    const expectedOff = { state: "off" };
    const expectedDisable = { isOk: true, value: { state: "off" } };

    expect(actualOn).toEqual(expectedOn);
    expect(actualOff).toEqual(expectedOff);
    expect(actualDisable).toEqual(expectedDisable);
    expect(actualDeletes).toEqual([]);
  });

  it("reports a registry failure with its tool message", async () => {
    const runner: CommandRunner = async () => {
      throw Object.assign(new Error("failed"), { stderr: "ERROR: Access is denied." });
    };

    const actual = await createWindowsAutostart({ runner, launch: LAUNCH }).enable();
    const actualReason = actual.isOk ? "" : actual.reason;

    const expectedDetail = "ERROR: Access is denied.";

    expect(actualReason).toContain(expectedDetail);
  });

  it("quotes only the parts with spaces", () => {
    const actual = composeRunCommand("C:\\Windows\\System32", {
      ...LAUNCH,
      cliFile: "C:\\a b\\cli.js",
    });

    const expected =
      'C:\\Windows\\System32\\conhost.exe --headless "C:\\Program Files\\nodejs\\node.exe" "C:\\a b\\cli.js" --service --port 4180';

    expect(actual).toBe(expected);
  });
});

describe("macOS and Linux autostart", () => {
  it("writes a LaunchAgent that runs --foreground and removes it on disable", async () => {
    const runner: CommandRunner = async () => ({ stdout: "", stderr: "" });
    const autostart = createAutostart({
      platform: "darwin",
      homeDirectory: folder,
      environment: {},
      launch: UNIX_LAUNCH,
      runner,
      detect: async () => "global",
    });
    const agentFile = path.join(folder, "Library", "LaunchAgents", "dev.flex-patchbay.plist");

    await autostart.enable();
    const actualPlist = await fileSystem.readFile(agentFile, "utf8");
    const actualAfterEnable = await autostart.read();
    await autostart.disable();
    const actualAfterDisable = await autostart.read();

    const expectedArgument = "<string>--foreground</string>";

    expect(actualPlist).toContain(expectedArgument);
    expect(actualAfterEnable).toEqual({ state: "on" });
    expect(actualAfterDisable).toEqual({ state: "off" });
  });

  it("writes a systemd user unit and enables it", async () => {
    const calls: RecordedCall[] = [];
    const runner: CommandRunner = async (file, args) => {
      calls.push({ file, args });

      return { stdout: "", stderr: "" };
    };
    const autostart = createAutostart({
      platform: "linux",
      homeDirectory: folder,
      environment: {},
      launch: UNIX_LAUNCH,
      runner,
      detect: async () => "global",
    });

    const actual = await autostart.enable();

    const expected = { isOk: true, value: { state: "on" } };
    const expectedCall = { file: "systemctl", args: ["--user", "enable", "flex-patchbay.service"] };

    expect(actual).toEqual(expected);
    expect(calls).toContainEqual(expectedCall);
  });
});

describe("autostart availability", () => {
  it("is unavailable with the install command when not installed globally", async () => {
    const registry = createRegistryRunner(false);
    const autostart = createAutostart({
      platform: "win32",
      homeDirectory: folder,
      environment: {},
      launch: LAUNCH,
      runner: registry.runner,
      detect: async () => "elsewhere",
    });

    const actualState = await autostart.read();
    const actualEnable = await autostart.enable();
    const actualWrites = registry.calls.filter((call) => call.args[0] === "add");

    const expectedState = {
      state: "unavailable",
      reason: expect.stringContaining("not installed globally"),
      installCommand: "npm i -g flex-patchbay",
    };
    const expectedFix = "npm i -g flex-patchbay";

    expect(actualState).toEqual(expectedState);
    expect(actualEnable.isOk).toBe(false);
    expect(actualEnable.isOk ? "" : actualEnable.fix).toContain(expectedFix);
    expect(actualWrites).toEqual([]);
  });

  it("is unavailable on a platform with no autostart", async () => {
    const autostart = createAutostart({
      platform: "freebsd",
      homeDirectory: folder,
      environment: {},
      launch: UNIX_LAUNCH,
      detect: async () => "global",
    });

    const actual = await autostart.read();

    const expectedState = "unavailable";

    expect(actual.state).toBe(expectedState);
  });
});

describe("detectInstall", () => {
  it("calls the package global when npm's global root holds this same folder", async () => {
    const globalRoot = path.join(folder, "global");
    const packageRoot = path.join(globalRoot, "flex-patchbay");
    await fileSystem.mkdir(packageRoot, { recursive: true });
    const runner: CommandRunner = async () => ({ stdout: `${globalRoot}\n`, stderr: "" });

    const actual = await detectInstall(runner, packageRoot);

    const expected = "global";

    expect(actual).toBe(expected);
  });

  it("calls an npx cache or a checkout elsewhere", async () => {
    const globalRoot = path.join(folder, "global");
    const npxRoot = path.join(folder, "_npx", "abc", "node_modules", "flex-patchbay");
    await fileSystem.mkdir(path.join(globalRoot, "flex-patchbay"), { recursive: true });
    await fileSystem.mkdir(npxRoot, { recursive: true });
    const runner: CommandRunner = async () => ({ stdout: globalRoot, stderr: "" });
    const failingRunner: CommandRunner = async () => {
      throw new Error("npm not found");
    };

    const actualNpx = await detectInstall(runner, npxRoot);
    const actualNoNpm = await detectInstall(failingRunner, npxRoot);

    const expected = "elsewhere";

    expect(actualNpx).toBe(expected);
    expect(actualNoNpm).toBe(expected);
  });
});
