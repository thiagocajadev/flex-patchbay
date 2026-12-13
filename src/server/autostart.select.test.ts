import fileSystem from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommandRunner, ServiceLaunch } from "./autostart.contract.ts";
import { createAutostart } from "./autostart.select.ts";
import {
  composeRunCommand,
  createWindowsAutostart,
  HKEY_USERS,
  RUN_KEY,
} from "./autostart.windows.ts";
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

type RegistryCall = RecordedCall & { script: string; method?: string };

const WMI_METHOD = /-MethodName (GetStringValue|SetStringValue|DeleteValue)/;
const PRESENCE_AFTER: Record<string, boolean> = { SetStringValue: true, DeleteValue: false };

// why: the Windows autostart speaks to WMI through an encoded PowerShell script, so the fake decodes it to learn which StdRegProv method was asked for
function createRegistryRunner(hasEntry: boolean) {
  const calls: RegistryCall[] = [];
  let isPresent = hasEntry;
  const runner: CommandRunner = async (file, args) => {
    const script = decodeEncodedScript(args);
    const method = WMI_METHOD.exec(script)?.[1];

    calls.push({ file, args, script, method });
    isPresent = PRESENCE_AFTER[method ?? ""] ?? isPresent;
    const stdout = method === "GetStringValue" && isPresent ? "on\r\n" : "off\r\n";

    return { stdout, stderr: "" };
  };
  const recorder = { runner, calls };

  return recorder;
}

function decodeEncodedScript(args: readonly string[]): string {
  const position = args.indexOf("-EncodedCommand");
  const encoded = position === -1 ? "" : (args[position + 1] ?? "");
  const script = Buffer.from(encoded, "base64").toString("utf16le");

  return script;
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
    const actualWrite = registry.calls.find((call) => call.method === "SetStringValue");

    const expectedCommand =
      'C:\\Windows\\System32\\conhost.exe --headless "C:\\Program Files\\nodejs\\node.exe" ' +
      `${LAUNCH.cliFile} --service --port 4180`;
    const expected = { isOk: true, value: { state: "on" } };

    expect(actual).toEqual(expected);
    expect(actualWrite?.script).toContain(`'${expectedCommand}'`);
    expect(actualWrite?.script).toContain("'flex-patchbay'");
    expect(actualWrite?.script).toContain("-MethodName CreateKey");
  });

  // regression (2026-12-13): reg.exe started by a child of the MSIX-packaged Claude app wrote HKCU into the app's private copy, so Windows never ran the entry at logon
  it("writes through WMI StdRegProv in the user's own hive, which no packaged app's registry copy can hold", async () => {
    const registry = createRegistryRunner(false);
    const autostart = createWindowsAutostart({
      runner: registry.runner,
      launch: LAUNCH,
      systemRoot: "C:\\Windows",
    });

    await autostart.enable();
    const actualWrite = registry.calls.find((call) => call.method === "SetStringValue");
    const actualRegistryTools = registry.calls.filter((call) => call.file.endsWith("reg.exe"));

    const expectedTool = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    const expectedClass = "-ClassName StdRegProv";
    const expectedHive = `hDefKey = [uint32]${HKEY_USERS}`;
    const expectedKey = "\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";

    expect(actualWrite?.file).toBe(expectedTool);
    expect(actualWrite?.script).toContain(expectedClass);
    expect(actualWrite?.script).toContain(expectedHive);
    expect(actualWrite?.script).toContain(expectedKey);
    expect(actualRegistryTools).toEqual([]);
  });

  it("reads on and off from the WMI answer, and disabling an absent value deletes nothing", async () => {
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
    const actualDeletes = absent.calls.filter((call) => call.method === "DeleteValue");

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
      throw Object.assign(new Error("failed"), { stderr: "StdRegProv SetStringValue returned 5" });
    };

    const actual = await createWindowsAutostart({ runner, launch: LAUNCH }).enable();
    const actualReason = actual.isOk ? "" : actual.reason;
    const actualFix = actual.isOk ? "" : actual.fix;

    const expectedDetail = "StdRegProv SetStringValue returned 5";

    expect(actualReason).toContain(expectedDetail);
    expect(actualFix).toContain(RUN_KEY);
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
    const actualWrites = registry.calls.filter((call) => call.method === "SetStringValue");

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

  it("lets an npm link turn the entry on, as a global install does", async () => {
    const autostart = createAutostart({
      platform: "darwin",
      homeDirectory: folder,
      environment: {},
      launch: UNIX_LAUNCH,
      runner: async () => ({ stdout: "", stderr: "" }),
      detect: async () => "linked",
    });

    const actualEnable = await autostart.enable();
    const actualState = await autostart.read();

    const expectedState = { state: "on" };

    expect(actualEnable.isOk).toBe(true);
    expect(actualState).toEqual(expectedState);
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

  it("calls an npm link to this checkout linked", async () => {
    const globalRoot = path.join(folder, "global");
    const checkout = path.join(folder, "checkout");
    await fileSystem.mkdir(globalRoot, { recursive: true });
    await fileSystem.mkdir(checkout, { recursive: true });
    await fileSystem.symlink(checkout, path.join(globalRoot, "flex-patchbay"), "junction");
    const runner: CommandRunner = async () => ({ stdout: globalRoot, stderr: "" });

    const actual = await detectInstall(runner, checkout);

    const expected = "linked";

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
