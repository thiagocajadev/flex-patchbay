import fileSystem from "node:fs/promises";
import path from "node:path";
import { type CommandRunner, describeCommandFailure, OFF, ON } from "./autostart.contract.ts";
import { quoteWhenSpaced } from "./autostart.windows.ts";
import {
  composeLauncherChange,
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
const LINK_FILE = `${LAUNCHER_NAME}.lnk`;
// why: the script reports a desktop it could not write on stdout with this prefix, so the Start menu shortcut still counts as made
const DESKTOP_FAILED = "desktop-failed: ";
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
    let output: string;

    try {
      await fileSystem.mkdir(path.dirname(fields.shortcutFile), { recursive: true });
      const ran = await options.runner(
        powershell,
        composePowerShellArguments(composeShortcutScript(fields)),
        { timeoutMs: POWERSHELL_TIMEOUT_MS },
      );
      output = ran.stdout;
    } catch (error) {
      return describeLauncherFailure(fields.shortcutFile, error);
    }

    const written = await read();

    if (written.state !== "on") {
      return describeLauncherFailure(fields.shortcutFile, new Error("PowerShell wrote no file"));
    }

    const changed = composeLauncherChange(ON, readDesktopFailure(output));

    return changed;
  };

  // why: the desktop link goes first, so a Start menu shortcut that cannot be removed leaves nothing else behind
  const disable = async (): Promise<LauncherChange> => {
    const desktopFailure = await removeDesktopLink(options.runner, powershell);

    try {
      await fileSystem.rm(fields.shortcutFile, { force: true });
    } catch (error) {
      return describeLauncherFailure(fields.shortcutFile, error);
    }

    const removed = composeLauncherChange(OFF, desktopFailure);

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
      LINK_FILE,
    ),
    targetPath: path.win32.join(systemFolder, "conhost.exe"),
    arguments: argumentParts.map(quoteWhenSpaced).join(" "),
    workingDirectory: options.homeDirectory,
    iconLocation: `${path.join(launch.iconFolder, ICON_FILE)},0`,
  };

  return fields;
}

// why: the Start menu shortcut is the one that counts; a desktop removal that fails is reported and the switch still turns off
async function removeDesktopLink(
  runner: CommandRunner,
  powershell: string,
): Promise<string | undefined> {
  try {
    await runner(powershell, composePowerShellArguments(composeDesktopRemovalScript()), {
      timeoutMs: POWERSHELL_TIMEOUT_MS,
    });

    return undefined;
  } catch (error) {
    const failure = `the desktop shortcut could not be removed (${describeCommandFailure(error)})`;

    return failure;
  }
}

function readDesktopFailure(output: string): string | undefined {
  const line = output.split(/\r?\n/).find((text) => text.startsWith(DESKTOP_FAILED));
  const failure =
    line === undefined
      ? undefined
      : `the desktop shortcut could not be written (${line.slice(DESKTOP_FAILED.length).trim()})`;

  return failure;
}

function composePowerShellArguments(script: string): string[] {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const args = ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded];

  return args;
}

// why: an encoded command reports errors as CLIXML, so the catch writes one plain line; values stay single-quoted literals. The desktop is resolved the way Windows does, so a OneDrive-redirected Desktop works, and a desktop that fails leaves the Start menu shortcut in place (SPEC 1)
function composeShortcutScript(fields: ShortcutFields): string {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "try {",
    "  $shell = New-Object -ComObject WScript.Shell",
    `  $link = $shell.CreateShortcut(${quotePowerShell(fields.shortcutFile)})`,
    ...composeLinkFields(fields),
    "} catch {",
    "  [Console]::Error.WriteLine($_.Exception.Message)",
    "  exit 1",
    "}",
    "try {",
    "  $desktop = [Environment]::GetFolderPath('Desktop')",
    "  if ([string]::IsNullOrEmpty($desktop)) { throw 'Windows reports no Desktop folder' }",
    `  $link = $shell.CreateShortcut((Join-Path $desktop ${quotePowerShell(LINK_FILE)}))`,
    ...composeLinkFields(fields),
    "} catch {",
    `  [Console]::Out.WriteLine(${quotePowerShell(DESKTOP_FAILED)} + $_.Exception.Message)`,
    "}",
  ].join("\n");

  return script;
}

function composeLinkFields(fields: ShortcutFields): string[] {
  const lines = [
    `  $link.TargetPath = ${quotePowerShell(fields.targetPath)}`,
    `  $link.Arguments = ${quotePowerShell(fields.arguments)}`,
    `  $link.WorkingDirectory = ${quotePowerShell(fields.workingDirectory)}`,
    `  $link.IconLocation = ${quotePowerShell(fields.iconLocation)}`,
    `  $link.Description = ${quotePowerShell(LAUNCHER_DESCRIPTION)}`,
    "  $link.Save()",
  ];

  return lines;
}

function composeDesktopRemovalScript(): string {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "try {",
    "  $desktop = [Environment]::GetFolderPath('Desktop')",
    "  if (-not [string]::IsNullOrEmpty($desktop)) {",
    `    $link = Join-Path $desktop ${quotePowerShell(LINK_FILE)}`,
    "    if (Test-Path -LiteralPath $link) { Remove-Item -LiteralPath $link -Force }",
    "  }",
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

export {
  composeDesktopRemovalScript,
  composePowerShellArguments,
  composeShortcutScript,
  createWindowsLauncher,
  quotePowerShell,
};
