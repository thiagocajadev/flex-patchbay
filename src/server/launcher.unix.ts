import fileSystem from "node:fs/promises";
import path from "node:path";
import { type CommandRunner, describeCommandFailure, OFF, ON } from "./autostart.contract.ts";
import {
  composeLauncherArguments,
  composeLauncherChange,
  describeLauncherFailure,
  LAUNCHER_DESCRIPTION,
  LAUNCHER_NAME,
  type Launcher,
  type LauncherChange,
  type LauncherLaunch,
  type LauncherState,
} from "./launcher.contract.ts";

type UnixLauncherOptions = {
  platform: "darwin" | "linux";
  homeDirectory: string;
  environment: Readonly<Record<string, string | undefined>>;
  launch: LauncherLaunch;
  runner: CommandRunner;
};

type LauncherFile =
  | { file: string; text: string; mode?: number }
  | { file: string; copyFrom: string };

type LauncherPlace = {
  marker: string;
  files: LauncherFile[];
  removals: string[];
  desktopText?: string;
};

const EXECUTABLE_MODE = 0o755;
const BUNDLE_ID = "dev.flex-patchbay.launcher";
const DESKTOP_ITEM = `${LAUNCHER_NAME}.desktop`;

// why: Spotlight indexes ~/Applications and desktop menus read $XDG_DATA_HOME/applications, both per user with no admin; not checked live (SPEC decision 10)
function createUnixLauncher(options: UnixLauncherOptions): Launcher {
  const place =
    options.platform === "darwin" ? composeMacBundle(options) : composeDesktopEntry(options);

  const read = async (): Promise<LauncherState> => {
    const hasMarker = await fileSystem.access(place.marker).then(
      () => true,
      () => false,
    );
    const state = hasMarker ? ON : OFF;

    return state;
  };

  const enable = async (): Promise<LauncherChange> => {
    try {
      for (const entry of place.files) {
        await writeLauncherFile(entry);
      }
    } catch (error) {
      return describeLauncherFailure(place.marker, error);
    }

    const desktopFailure =
      place.desktopText === undefined
        ? undefined
        : await writeDesktopItem(options, place.desktopText);
    const written = composeLauncherChange(ON, desktopFailure);

    return written;
  };

  const disable = async (): Promise<LauncherChange> => {
    try {
      for (const removal of place.removals) {
        await fileSystem.rm(removal, { recursive: true, force: true });
      }
    } catch (error) {
      return describeLauncherFailure(place.marker, error);
    }

    const desktopFailure =
      place.desktopText === undefined ? undefined : await removeDesktopItem(options);
    const removed = composeLauncherChange(OFF, desktopFailure);

    return removed;
  };

  const launcher: Launcher = { read, enable, disable };

  return launcher;
}

// why: a desktop that cannot be written keeps the app menu entry and says what failed; no desktop folder is created on a machine that has none (SPEC 1)
async function writeDesktopItem(
  options: UnixLauncherOptions,
  text: string,
): Promise<string | undefined> {
  const folder = await findDesktopFolder(options);
  const isFolder = await fileSystem.stat(folder).then(
    (stats) => stats.isDirectory(),
    () => false,
  );

  if (!isFolder) {
    const missing = `the desktop shortcut was not written (there is no desktop folder at ${folder})`;

    return missing;
  }

  const file = path.posix.join(folder, DESKTOP_ITEM);

  try {
    await writeLauncherFile({ file, text, mode: EXECUTABLE_MODE });
  } catch (error) {
    const failure = `the desktop shortcut could not be written (${describeCommandFailure(error)})`;

    return failure;
  }

  // why: GNOME asks before running a desktop file it does not trust; a desktop without gio needs no mark
  await options.runner("gio", ["set", file, "metadata::trusted", "true"]).catch(() => undefined);

  return undefined;
}

async function removeDesktopItem(options: UnixLauncherOptions): Promise<string | undefined> {
  const file = path.posix.join(await findDesktopFolder(options), DESKTOP_ITEM);

  try {
    await fileSystem.rm(file, { force: true });

    return undefined;
  } catch (error) {
    const failure = `the desktop shortcut could not be removed (${describeCommandFailure(error)})`;

    return failure;
  }
}

// why: xdg-user-dir names the desktop in the user's language (~/Área de Trabalho); it answers the home folder itself when no desktop is set, which is not a desktop
async function findDesktopFolder(options: UnixLauncherOptions): Promise<string> {
  const home = options.homeDirectory;
  const fallback = path.posix.join(home, "Desktop");
  const named = await options.runner("xdg-user-dir", ["DESKTOP"]).then(
    (output) => output.stdout.trim(),
    () => "",
  );
  const isDesktop = named.startsWith("/") && path.posix.resolve(named) !== path.posix.resolve(home);
  const folder = isDesktop ? named : fallback;

  return folder;
}

async function writeLauncherFile(entry: LauncherFile): Promise<void> {
  await fileSystem.mkdir(path.dirname(entry.file), { recursive: true });

  if ("copyFrom" in entry) {
    await fileSystem.copyFile(entry.copyFrom, entry.file);
    return;
  }

  await fileSystem.writeFile(entry.file, entry.text, { encoding: "utf8", mode: entry.mode });

  // why: writeFile applies the mode only when it creates the file, so a rewrite keeps the script executable this way
  if (entry.mode !== undefined) {
    await fileSystem.chmod(entry.file, entry.mode);
  }
}

function composeMacBundle(options: UnixLauncherOptions): LauncherPlace {
  const bundle = path.posix.join(options.homeDirectory, "Applications", `${LAUNCHER_NAME}.app`);
  const contents = path.posix.join(bundle, "Contents");
  const place: LauncherPlace = {
    marker: bundle,
    files: [
      { file: path.posix.join(contents, "Info.plist"), text: composeInfoPlist() },
      {
        file: path.posix.join(contents, "MacOS", LAUNCHER_NAME),
        text: composeShellScript(options.launch),
        mode: EXECUTABLE_MODE,
      },
      {
        file: path.posix.join(contents, "Resources", `${LAUNCHER_NAME}.icns`),
        copyFrom: path.join(options.launch.iconFolder, `${LAUNCHER_NAME}.icns`),
      },
    ],
    removals: [bundle],
  };

  return place;
}

// why: LSUIElement keeps the Dock from showing an icon for the instant the script runs
function composeInfoPlist(): string {
  const entries: [string, string][] = [
    ["CFBundleName", LAUNCHER_NAME],
    ["CFBundleDisplayName", LAUNCHER_NAME],
    ["CFBundleIdentifier", BUNDLE_ID],
    ["CFBundleExecutable", LAUNCHER_NAME],
    ["CFBundleIconFile", LAUNCHER_NAME],
    ["CFBundlePackageType", "APPL"],
    ["CFBundleInfoDictionaryVersion", "6.0"],
  ];
  const plist = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    ...entries.map(([key, value]) => `  <key>${key}</key>\n  <string>${value}</string>`),
    "  <key>LSUIElement</key>",
    "  <true/>",
    "</dict>",
    "</plist>",
    "",
  ].join("\n");

  return plist;
}

function composeShellScript(launch: LauncherLaunch): string {
  const command = composeLauncherArguments(launch).map(quoteShell).join(" ");
  const script = ["#!/bin/sh", `exec ${command}`, ""].join("\n");

  return script;
}

function quoteShell(part: string): string {
  const quoted = `'${part.replaceAll("'", "'\\''")}'`;

  return quoted;
}

function composeDesktopEntry(options: UnixLauncherOptions): LauncherPlace {
  const dataHome = options.environment.XDG_DATA_HOME?.startsWith("/")
    ? options.environment.XDG_DATA_HOME
    : path.posix.join(options.homeDirectory, ".local", "share");
  const desktopFile = path.posix.join(dataHome, "applications", DESKTOP_ITEM);
  const desktopText = composeDesktopText(options.launch);
  const iconTheme = path.posix.join(dataHome, "icons", "hicolor");
  const pngIcon = path.posix.join(iconTheme, "512x512", "apps", `${LAUNCHER_NAME}.png`);
  const svgIcon = path.posix.join(iconTheme, "scalable", "apps", `${LAUNCHER_NAME}.svg`);
  const place: LauncherPlace = {
    marker: desktopFile,
    files: [
      { file: pngIcon, copyFrom: path.join(options.launch.iconFolder, "icon-512.png") },
      { file: svgIcon, copyFrom: path.join(options.launch.iconFolder, `${LAUNCHER_NAME}.svg`) },
      { file: desktopFile, text: desktopText },
    ],
    removals: [desktopFile, pngIcon, svgIcon],
    desktopText,
  };

  return place;
}

function composeDesktopText(launch: LauncherLaunch): string {
  const exec = composeLauncherArguments(launch).map(quoteDesktopArgument).join(" ");
  const entry = [
    "[Desktop Entry]",
    "Type=Application",
    "Version=1.5",
    `Name=${LAUNCHER_NAME}`,
    `Comment=${LAUNCHER_DESCRIPTION}`,
    `Exec=${exec}`,
    `Icon=${LAUNCHER_NAME}`,
    "Terminal=false",
    "Categories=Development;",
    "StartupNotify=false",
    "",
  ].join("\n");

  return entry;
}

// why: the Desktop Entry spec quotes an Exec argument with \ before " ` $ \, then escapes \ again as a string value, and a literal % is written %%
function quoteDesktopArgument(part: string): string {
  const quoted = `"${part.replace(/["`$\\]/g, (character) => `\\${character}`)}"`;
  const escaped = quoted.replaceAll("\\", "\\\\").replaceAll("%", "%%");

  return escaped;
}

export { createUnixLauncher };
