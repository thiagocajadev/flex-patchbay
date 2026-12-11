import fileSystem from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommandRunner } from "./autostart.contract.ts";
import type { LauncherLaunch } from "./launcher.contract.ts";
import { createLauncher } from "./launcher.select.ts";
import { createUnixLauncher } from "./launcher.unix.ts";
import {
  composeShortcutScript,
  createWindowsLauncher,
  quotePowerShell,
} from "./launcher.windows.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";

type RecordedCall = { file: string; args: readonly string[]; timeoutMs?: number };

// why: a machine without xdg-user-dir or gio, so the launcher falls back to ~/Desktop and skips the trust mark
const absentTools: CommandRunner = async (file) => {
  throw Object.assign(new Error(`${file} not found`), { code: "ENOENT" });
};

let folder: string;
let iconFolder: string;

beforeEach(async () => {
  folder = await createScratchFolder("launcher");
  iconFolder = path.join(folder, "install", "dist", "web", "icons");
  await fileSystem.mkdir(iconFolder, { recursive: true });
  await Promise.all(
    ["flex-patchbay.ico", "flex-patchbay.icns", "icon-512.png", "flex-patchbay.svg"].map((file) =>
      fileSystem.writeFile(path.join(iconFolder, file), `icon ${file}`),
    ),
  );
});

afterEach(async () => {
  await removeScratchFolder(folder);
});

function windowsLaunch(): LauncherLaunch {
  const launch: LauncherLaunch = {
    nodePath: "C:\\Program Files\\nodejs\\node.exe",
    cliFile:
      "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\flex-patchbay\\dist\\server\\cli.start.js",
    port: 4180,
    iconFolder,
  };

  return launch;
}

function unixLaunch(): LauncherLaunch {
  const launch: LauncherLaunch = {
    nodePath: "/usr/local/bin/node",
    cliFile: "/usr/local/lib/node_modules/flex-patchbay/dist/server/cli.start.js",
    port: 4180,
    iconFolder,
  };

  return launch;
}

function decodeScript(args: readonly string[]): string {
  const encoded = args[args.indexOf("-EncodedCommand") + 1] ?? "";
  const script = Buffer.from(encoded, "base64").toString("utf16le");

  return script;
}

// why: stands in for PowerShell, writing the .lnk the script names so the launcher's own check sees it
function createShortcutRunner(isWriting: boolean) {
  const calls: RecordedCall[] = [];
  const runner: CommandRunner = async (file, args, options) => {
    calls.push({ file, args, timeoutMs: options?.timeoutMs });
    const target = /CreateShortcut\('(.+)'\)/.exec(decodeScript(args))?.[1];

    if (isWriting && target !== undefined) {
      await fileSystem.writeFile(target.replaceAll("''", "'"), "lnk");
    }

    return { stdout: "", stderr: "" };
  };
  const recorder = { runner, calls };

  return recorder;
}

function startMenuShortcut(): string {
  const shortcut = path.join(
    folder,
    "Roaming",
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
    "flex-patchbay.lnk",
  );

  return shortcut;
}

describe("Windows app shortcut", () => {
  it("writes a Start menu .lnk that runs conhost --headless with the CLI and the icon", async () => {
    const shell = createShortcutRunner(true);
    const launcher = createWindowsLauncher({
      runner: shell.runner,
      launch: windowsLaunch(),
      homeDirectory: folder,
      environment: { APPDATA: path.join(folder, "Roaming") },
      systemRoot: "C:\\Windows",
    });

    const actual = await launcher.enable();
    const actualCall = shell.calls[0];
    const actualScript = decodeScript(actualCall?.args ?? []);
    const actualState = await launcher.read();

    const expected = { isOk: true, value: { state: "on" } };
    const expectedTool = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    const expectedArguments =
      '--headless "C:\\Program Files\\nodejs\\node.exe" ' +
      `${windowsLaunch().cliFile} --port 4180`;

    expect(actual).toEqual(expected);
    expect(actualCall?.file).toBe(expectedTool);
    expect(actualCall?.args.slice(0, 3)).toEqual([
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
    ]);
    expect(actualCall?.timeoutMs).toBeGreaterThan(5000);
    expect(actualScript).toContain(`CreateShortcut('${startMenuShortcut()}')`);
    expect(actualScript).toContain("$link.TargetPath = 'C:\\Windows\\System32\\conhost.exe'");
    expect(actualScript).toContain(`$link.Arguments = '${expectedArguments}'`);
    expect(actualScript).toContain(
      `$link.IconLocation = '${path.join(iconFolder, "flex-patchbay.ico")},0'`,
    );
    expect(actualState).toEqual({ state: "on" });
  });

  it("removes the shortcut, and turning it off when there is none changes nothing", async () => {
    const shell = createShortcutRunner(true);
    const launcher = createWindowsLauncher({
      runner: shell.runner,
      launch: windowsLaunch(),
      homeDirectory: folder,
      environment: { APPDATA: path.join(folder, "Roaming") },
    });

    await launcher.enable();
    const actualOff = await launcher.disable();
    const actualAgain = await launcher.disable();
    const actualState = await launcher.read();

    const expected = { isOk: true, value: { state: "off" } };

    expect(actualOff).toEqual(expected);
    expect(actualAgain).toEqual(expected);
    expect(actualState).toEqual({ state: "off" });
  });

  it("reports a PowerShell failure with its message and the place to check", async () => {
    const runner: CommandRunner = async () => {
      throw Object.assign(new Error("exit 1"), { stderr: "Access to the path is denied.\r\n" });
    };
    const launcher = createWindowsLauncher({
      runner,
      launch: windowsLaunch(),
      homeDirectory: folder,
      environment: { APPDATA: path.join(folder, "Roaming") },
    });

    const actual = await launcher.enable();

    const expectedReason = "Access to the path is denied.";

    expect(actual.isOk).toBe(false);
    expect(actual.isOk ? "" : actual.reason).toContain(expectedReason);
    expect(actual.isOk ? "" : actual.fix).toContain(startMenuShortcut());
  });

  it("reports a PowerShell run that wrote no file", async () => {
    const shell = createShortcutRunner(false);
    const launcher = createWindowsLauncher({
      runner: shell.runner,
      launch: windowsLaunch(),
      homeDirectory: folder,
      environment: { APPDATA: path.join(folder, "Roaming") },
    });

    const actual = await launcher.enable();

    const expectedReason = "PowerShell wrote no file";

    expect(actual.isOk ? "" : actual.reason).toContain(expectedReason);
  });

  it("doubles every quote character PowerShell would end a literal at", () => {
    const actual = quotePowerShell("C:\\Users\\O'Brien\u2019s\\x");

    const expected = "'C:\\Users\\O''Brien\u2019\u2019s\\x'";

    expect(actual).toBe(expected);
  });

  it("keeps a path with a quote inside its literal in the script", () => {
    const actual = composeShortcutScript({
      shortcutFile: "C:\\Users\\O'Brien\\flex-patchbay.lnk",
      targetPath: "C:\\Windows\\System32\\conhost.exe",
      arguments: "--headless node cli.js",
      workingDirectory: "C:\\Users\\O'Brien",
      iconLocation: "C:\\icons\\flex-patchbay.ico,0",
    });

    const expected = "CreateShortcut('C:\\Users\\O''Brien\\flex-patchbay.lnk')";

    expect(actual).toContain(expected);
  });

  it("adds a desktop .lnk in the folder Windows names, with the same target and icon", () => {
    const actual = composeShortcutScript({
      shortcutFile: "C:\\Start\\flex-patchbay.lnk",
      targetPath: "C:\\Windows\\System32\\conhost.exe",
      arguments: "--headless node cli.js",
      workingDirectory: "C:\\Users\\dev",
      iconLocation: "C:\\icons\\flex-patchbay.ico,0",
    });

    const expectedDesktop = "CreateShortcut((Join-Path $desktop 'flex-patchbay.lnk'))";

    expect(actual).toContain("[Environment]::GetFolderPath('Desktop')");
    expect(actual).toContain(expectedDesktop);
    expect(actual.split("$link.IconLocation = 'C:\\icons\\flex-patchbay.ico,0'")).toHaveLength(3);
  });

  it("keeps the Start menu shortcut and reports a desktop it could not write", async () => {
    const shell = createShortcutRunner(true);
    const runner: CommandRunner = async (file, args, options) => {
      await shell.runner(file, args, options);

      return { stdout: "desktop-failed: Access to the path is denied.\r\n", stderr: "" };
    };
    const launcher = createWindowsLauncher({
      runner,
      launch: windowsLaunch(),
      homeDirectory: folder,
      environment: { APPDATA: path.join(folder, "Roaming") },
    });

    const actual = await launcher.enable();

    const expected = {
      isOk: true,
      value: { state: "on" },
      desktopFailure: "the desktop shortcut could not be written (Access to the path is denied.)",
    };

    expect(actual).toEqual(expected);
  });

  it("removes the desktop .lnk even when the Start menu one cannot be removed", async () => {
    const shell = createShortcutRunner(true);
    const launcher = createWindowsLauncher({
      runner: shell.runner,
      launch: windowsLaunch(),
      homeDirectory: folder,
      environment: { APPDATA: path.join(folder, "Roaming") },
    });

    await fileSystem.mkdir(startMenuShortcut(), { recursive: true });
    await fileSystem.writeFile(path.join(startMenuShortcut(), "inside"), "x");
    const actualOff = await launcher.disable();
    const actualScript = decodeScript(shell.calls[0]?.args ?? []);

    expect(actualScript).toContain("Join-Path $desktop 'flex-patchbay.lnk'");
    expect(actualScript).toContain("Remove-Item -LiteralPath $link -Force");
    expect(actualOff.isOk).toBe(false);
  });
});

describe("macOS app shortcut", () => {
  it("writes an app bundle in ~/Applications with an executable script and the icon", async () => {
    const launcher = createUnixLauncher({
      platform: "darwin",
      runner: absentTools,
      homeDirectory: folder,
      environment: {},
      launch: unixLaunch(),
    });
    const contents = path.join(folder, "Applications", "flex-patchbay.app", "Contents");

    const actual = await launcher.enable();
    const actualScript = await fileSystem.readFile(
      path.join(contents, "MacOS", "flex-patchbay"),
      "utf8",
    );
    const actualPlist = await fileSystem.readFile(path.join(contents, "Info.plist"), "utf8");
    const actualIcon = await fileSystem.readFile(
      path.join(contents, "Resources", "flex-patchbay.icns"),
      "utf8",
    );
    const actualMode = (await fileSystem.stat(path.join(contents, "MacOS", "flex-patchbay"))).mode;

    const expectedScript =
      "#!/bin/sh\nexec '/usr/local/bin/node' " +
      "'/usr/local/lib/node_modules/flex-patchbay/dist/server/cli.start.js' '--port' '4180'\n";
    const isWindows = process.platform === "win32";

    expect(actual).toEqual({ isOk: true, value: { state: "on" } });
    expect(actualScript).toBe(expectedScript);
    expect(actualPlist).toContain(
      "<key>CFBundleExecutable</key>\n  <string>flex-patchbay</string>",
    );
    expect(actualPlist).toContain("<key>CFBundleIconFile</key>\n  <string>flex-patchbay</string>");
    expect(actualIcon).toBe("icon flex-patchbay.icns");
    expect(isWindows || (actualMode & 0o111) !== 0).toBe(true);
  });

  it("escapes a single quote in the script and removes the whole bundle on disable", async () => {
    const launcher = createUnixLauncher({
      platform: "darwin",
      runner: absentTools,
      homeDirectory: folder,
      environment: {},
      launch: { ...unixLaunch(), nodePath: "/Users/o'brien/.nvm/node" },
    });
    const bundle = path.join(folder, "Applications", "flex-patchbay.app");

    await launcher.enable();
    const actualScript = await fileSystem.readFile(
      path.join(bundle, "Contents", "MacOS", "flex-patchbay"),
      "utf8",
    );
    const actualOff = await launcher.disable();
    const actualState = await launcher.read();
    const actualExists = await fileSystem.access(bundle).then(
      () => true,
      () => false,
    );

    const expectedQuoted = "exec '/Users/o'\\''brien/.nvm/node'";

    expect(actualScript).toContain(expectedQuoted);
    expect(actualOff).toEqual({ isOk: true, value: { state: "off" } });
    expect(actualState).toEqual({ state: "off" });
    expect(actualExists).toBe(false);
  });
});

describe("Linux app shortcut", () => {
  // why: XDG_DATA_HOME counts only as an absolute POSIX path, which a Windows scratch folder is not
  it.skipIf(process.platform === "win32")(
    "writes a desktop entry and the icons under XDG_DATA_HOME",
    async () => {
      const root = path.join(folder, "data");
      await fileSystem.mkdir(path.join(folder, "home", "Desktop"), { recursive: true });
      const launcher = createUnixLauncher({
        platform: "linux",
        runner: absentTools,
        homeDirectory: path.join(folder, "home"),
        environment: { XDG_DATA_HOME: root },
        launch: { ...unixLaunch(), nodePath: "/opt/node 26/bin/node" },
      });

      const actual = await launcher.enable();
      const actualEntry = await fileSystem.readFile(
        path.join(root, "applications", "flex-patchbay.desktop"),
        "utf8",
      );
      const actualPng = await fileSystem.readFile(
        path.join(root, "icons", "hicolor", "512x512", "apps", "flex-patchbay.png"),
        "utf8",
      );

      const expectedExec =
        'Exec="/opt/node 26/bin/node" ' +
        '"/usr/local/lib/node_modules/flex-patchbay/dist/server/cli.start.js" "--port" "4180"';

      expect(actual).toEqual({ isOk: true, value: { state: "on" } });
      expect(actualEntry).toContain(expectedExec);
      expect(actualEntry).toContain("Icon=flex-patchbay");
      expect(actualEntry).toContain("Terminal=false");
      expect(actualPng).toBe("icon icon-512.png");
    },
  );

  it("escapes Exec characters the desktop entry spec reserves", async () => {
    const launcher = createUnixLauncher({
      platform: "linux",
      runner: absentTools,
      homeDirectory: folder,
      environment: {},
      launch: { ...unixLaunch(), nodePath: '/home/a"b/$x\\%/node' },
    });

    await launcher.enable();
    const actualEntry = await fileSystem.readFile(
      path.join(folder, ".local", "share", "applications", "flex-patchbay.desktop"),
      "utf8",
    );

    const expectedExec = 'Exec="/home/a\\\\"b/\\\\$x\\\\\\\\%%/node"';

    expect(actualEntry).toContain(expectedExec);
  });

  it("removes the entry and both icons, and off with nothing there succeeds", async () => {
    const launcher = createUnixLauncher({
      platform: "linux",
      runner: absentTools,
      homeDirectory: folder,
      environment: {},
      launch: unixLaunch(),
    });
    const share = path.join(folder, ".local", "share");

    const actualFirstOff = await launcher.disable();
    await launcher.enable();
    const actualOff = await launcher.disable();
    const actualLeft = await Promise.all(
      [
        path.join(share, "applications", "flex-patchbay.desktop"),
        path.join(share, "icons", "hicolor", "512x512", "apps", "flex-patchbay.png"),
        path.join(share, "icons", "hicolor", "scalable", "apps", "flex-patchbay.svg"),
      ].map((file) =>
        fileSystem.access(file).then(
          () => file,
          () => undefined,
        ),
      ),
    );

    const expected = { isOk: true, value: { state: "off" } };

    expect(actualFirstOff).toEqual(expected);
    expect(actualOff).toEqual(expected);
    expect(actualLeft.filter(Boolean)).toEqual([]);
  });

  it("writes an executable desktop item on ~/Desktop and removes it on off", async () => {
    const desktop = path.join(folder, "Desktop");
    const item = path.join(desktop, "flex-patchbay.desktop");

    await fileSystem.mkdir(desktop);
    const launcher = createUnixLauncher({
      platform: "linux",
      runner: absentTools,
      homeDirectory: folder,
      environment: {},
      launch: unixLaunch(),
    });

    const actualOn = await launcher.enable();
    const actualItem = await fileSystem.readFile(item, "utf8");
    const actualMode = (await fileSystem.stat(item)).mode & 0o777;
    const actualOff = await launcher.disable();
    const actualLeft = await fileSystem.access(item).then(
      () => true,
      () => false,
    );

    expect(actualOn).toEqual({ isOk: true, value: { state: "on" } });
    expect(actualItem).toContain("Icon=flex-patchbay");

    if (process.platform !== "win32") {
      expect(actualMode).toBe(0o755);
    }

    expect(actualOff).toEqual({ isOk: true, value: { state: "off" } });
    expect(actualLeft).toBe(false);
  });

  // why: xdg-user-dir answers an absolute POSIX path, which a Windows scratch folder is not
  it.skipIf(process.platform === "win32")(
    "uses the desktop xdg-user-dir names and marks the item trusted",
    async () => {
      const named = path.join(folder, "Area de Trabalho");
      const calls: RecordedCall[] = [];
      const runner: CommandRunner = async (file, args) => {
        calls.push({ file, args });
        const stdout = file === "xdg-user-dir" ? `${named}\n` : "";

        return { stdout, stderr: "" };
      };

      await fileSystem.mkdir(named);
      const launcher = createUnixLauncher({
        platform: "linux",
        runner,
        homeDirectory: path.join(folder, "home"),
        environment: {},
        launch: unixLaunch(),
      });

      const actual = await launcher.enable();
      const actualTrust = calls.find((call) => call.file === "gio")?.args;

      const expectedItem = path.posix.join(named, "flex-patchbay.desktop");

      expect(actual.isOk && actual.desktopFailure).toBeUndefined();
      expect(actualTrust).toEqual(["set", expectedItem, "metadata::trusted", "true"]);
    },
  );

  it("keeps the app menu entry and reports a machine with no desktop folder", async () => {
    const launcher = createUnixLauncher({
      platform: "linux",
      runner: absentTools,
      homeDirectory: folder,
      environment: {},
      launch: unixLaunch(),
    });

    const actual = await launcher.enable();
    const actualState = await launcher.read();

    expect(actual.isOk).toBe(true);
    expect(actual.isOk ? actual.desktopFailure : "").toContain("there is no desktop folder at");
    expect(actualState).toEqual({ state: "on" });
  });

  it("reports a folder it cannot write", async () => {
    const blocked = path.join(folder, "blocked");

    await fileSystem.writeFile(blocked, "a file where a folder should be");
    const launcher = createUnixLauncher({
      platform: "linux",
      runner: absentTools,
      homeDirectory: blocked,
      environment: {},
      launch: unixLaunch(),
    });

    const actual = await launcher.enable();

    const expectedFix = "flex-patchbay.desktop can be written";

    expect(actual.isOk).toBe(false);
    expect(actual.isOk ? "" : actual.fix).toContain(expectedFix);
  });
});

describe("app shortcut availability", () => {
  it("is unavailable when not installed globally, refuses on, and still allows off", async () => {
    const shell = createShortcutRunner(true);
    const launcher = createLauncher({
      platform: "win32",
      homeDirectory: folder,
      environment: { APPDATA: path.join(folder, "Roaming") },
      launch: windowsLaunch(),
      runner: shell.runner,
      detect: async () => "elsewhere",
    });

    const actualState = await launcher.read();
    const actualEnable = await launcher.enable();
    const actualCallsOnEnable = shell.calls.length;
    const actualDisable = await launcher.disable();

    const expectedState = {
      state: "unavailable",
      reason: expect.stringContaining("not installed globally"),
      installCommand: "npm i -g flex-patchbay",
    };
    const expectedFix = 'then run "flex-patchbay shortcut on"';

    expect(actualState).toEqual(expectedState);
    expect(actualEnable.isOk ? "" : actualEnable.fix).toContain(expectedFix);
    expect(actualCallsOnEnable).toBe(0);
    expect(actualDisable).toEqual({ isOk: true, value: { state: "off" } });
  });

  it("is unavailable on a platform with no app menu", async () => {
    const launcher = createLauncher({
      platform: "freebsd",
      homeDirectory: folder,
      environment: {},
      launch: unixLaunch(),
      detect: async () => "global",
    });

    const actual = await launcher.read();

    const expected = "unavailable";

    expect(actual.state).toBe(expected);
  });
});
