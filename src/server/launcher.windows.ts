import fileSystem from "node:fs/promises";
import path from "node:path";
import { type CommandRunner, OFF, ON } from "./autostart.contract.ts";
import { quoteWhenSpaced } from "./autostart.windows.ts";
import {
  describeLauncherFailure,
  LAUNCHER_DESCRIPTION,
  LAUNCHER_NAME,
  type Launcher,
  type LauncherChange,
  type LauncherLaunch,
  type LauncherState,
} from "./launcher.contract.ts";

type WindowsLauncherOptions = {
  runner: CommandRunner;
  launch: LauncherLaunch;
  homeDirectory: string;
  environment: Readonly<Record<string, string | undefined>>;
  systemRoot?: string;
};

type ShortcutFields = {
  shortcutFile: string;
  targetPath: string;
  arguments: string;
  workingDirectory: string;
  iconLocation: string;
};

const ICON_FILE = "flex-patchbay.ico";
// why: PowerShell's first start can take several seconds on a cold machine
const POWERSHELL_TIMEOUT_MS = 30_000;
// why: PowerShell ends a single-quoted string at any of these four characters, so each is doubled to stay literal
const POWERSHELL_QUOTES = /['\u2018\u2019\u201A\u201B]/g;

// why: Windows search lists the user's Start menu Programs folder, which needs no admin
function createWindowsLauncher(options: WindowsLauncherOptions): Launcher {
  const systemFolder = path.win32.join(
    options.systemRoot ?? options.environment.SystemRoot ?? "C:\\Windows",
    "System32",
  );
  const powershell = path.win32.join(systemFolder, "WindowsPowerShell", "v1.0", "powershell.exe");
  const fields = composeShortcutFields(options, systemFolder);

  const read = async (): Promise<LauncherState> => {
    const hasShortcut = await fileSystem.access(fields.shortcutFile).then(
      () => true,
      () => false,
    );
    const state = hasShortcut ? ON : OFF;

    return state;
  };

  const enable = async (): Promise<LauncherChange> => {
    try {
      await fileSystem.mkdir(path.dirname(fields.shortcutFile), { recursive: true });
      await options.runner(powershell, composePowerShellArguments(fields), {
        timeoutMs: POWERSHELL_TIMEOUT_MS,
      });
    } catch (error) {
      return describeLauncherFailure(fields.shortcutFile, error);
    }

    const written = await read();
    const changed: LauncherChange =
      written.state === "on"
        ? { isOk: true, value: ON }
        : describeLauncherFailure(fields.shortcutFile, new Error("PowerShell wrote no file"));

    return changed;
  };

  const disable = async (): Promise<LauncherChange> => {
    try {
      await fileSystem.rm(fields.shortcutFile, { force: true });
    } catch (error) {
      return describeLauncherFailure(fields.shortcutFile, error);
    }

    const removed: LauncherChange = { isOk: true, value: OFF };

    return removed;
  };

  const launcher: Launcher = { read, enable, disable };

  return launcher;
}

// why: conhost --headless gives node.exe a console nobody sees, as the autostart entry does
function composeShortcutFields(
  options: WindowsLauncherOptions,
  systemFolder: string,
): ShortcutFields {
  const { launch } = options;
  const roamingFolder =
    options.environment.APPDATA ?? path.join(options.homeDirectory, "AppData", "Roaming");
  const argumentParts = [
    "--headless",
    launch.nodePath,
    launch.cliFile,
    "--port",
    String(launch.port),
  ];
  const fields: ShortcutFields = {
    shortcutFile: path.join(
      roamingFolder,
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
      `${LAUNCHER_NAME}.lnk`,
    ),
    targetPath: path.win32.join(systemFolder, "conhost.exe"),
    arguments: argumentParts.map(quoteWhenSpaced).join(" "),
    workingDirectory: options.homeDirectory,
    iconLocation: `${path.join(launch.iconFolder, ICON_FILE)},0`,
  };

  return fields;
}

function composePowerShellArguments(fields: ShortcutFields): string[] {
  const script = composeShortcutScript(fields);
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const args = ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded];

  return args;
}

// why: an encoded command reports errors as CLIXML, so the catch writes one plain line; values stay single-quoted literals
function composeShortcutScript(fields: ShortcutFields): string {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "try {",
    "  $shell = New-Object -ComObject WScript.Shell",
    `  $link = $shell.CreateShortcut(${quotePowerShell(fields.shortcutFile)})`,
    `  $link.TargetPath = ${quotePowerShell(fields.targetPath)}`,
    `  $link.Arguments = ${quotePowerShell(fields.arguments)}`,
    `  $link.WorkingDirectory = ${quotePowerShell(fields.workingDirectory)}`,
    `  $link.IconLocation = ${quotePowerShell(fields.iconLocation)}`,
    `  $link.Description = ${quotePowerShell(LAUNCHER_DESCRIPTION)}`,
    "  $link.Save()",
    "} catch {",
    "  [Console]::Error.WriteLine($_.Exception.Message)",
    "  exit 1",
    "}",
  ].join("\n");

  return script;
}

function quotePowerShell(text: string): string {
  const quoted = `'${text.replace(POWERSHELL_QUOTES, (quote) => `${quote}${quote}`)}'`;

  return quoted;
}

export { composeShortcutScript, createWindowsLauncher, quotePowerShell };
