import fileSystem from "node:fs/promises";
import path from "node:path";
import { OFF, ON } from "./autostart.contract.ts";
import {
  composeLauncherArguments,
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
};

type LauncherFile =
  | { file: string; text: string; mode?: number }
  | { file: string; copyFrom: string };

type LauncherPlace = { marker: string; files: LauncherFile[]; removals: string[] };

const EXECUTABLE_MODE = 0o755;
const BUNDLE_ID = "dev.flex-patchbay.launcher";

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

    const written: LauncherChange = { isOk: true, value: ON };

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

    const removed: LauncherChange = { isOk: true, value: OFF };

    return removed;
  };

  const launcher: Launcher = { read, enable, disable };

  return launcher;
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
  const desktopFile = path.posix.join(dataHome, "applications", `${LAUNCHER_NAME}.desktop`);
  const iconTheme = path.posix.join(dataHome, "icons", "hicolor");
  const pngIcon = path.posix.join(iconTheme, "512x512", "apps", `${LAUNCHER_NAME}.png`);
  const svgIcon = path.posix.join(iconTheme, "scalable", "apps", `${LAUNCHER_NAME}.svg`);
  const place: LauncherPlace = {
    marker: desktopFile,
    files: [
      { file: pngIcon, copyFrom: path.join(options.launch.iconFolder, "icon-512.png") },
      { file: svgIcon, copyFrom: path.join(options.launch.iconFolder, `${LAUNCHER_NAME}.svg`) },
      { file: desktopFile, text: composeDesktopText(options.launch) },
    ],
    removals: [desktopFile, pngIcon, svgIcon],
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
