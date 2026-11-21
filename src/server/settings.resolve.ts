import os from "node:os";
import path from "node:path";
import { HOME_VARIABLE, type SettingsResult } from "./settings.contract.ts";

type SettingsHost = {
  env: Readonly<Record<string, string | undefined>>;
  platform: NodeJS.Platform;
  homeDirectory: string;
};

type PathStyle = typeof path.posix;

const APP_FOLDER = "flex-patchbay";
const WINDOWS_ROOTED_PATH = /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/;

function resolveSettingsDir(host: SettingsHost): SettingsResult<string> {
  const pathStyle = selectPathStyle(host.platform);
  const override = host.env[HOME_VARIABLE];

  if (override !== undefined && override !== "") {
    const overrideResult = resolveOverride(override, host.platform);

    return overrideResult;
  }

  const directory = pathStyle.join(resolveConfigBase(host, pathStyle), APP_FOLDER);
  const defaultResult: SettingsResult<string> = { isOk: true, value: directory };

  return defaultResult;
}

function resolveOverride(override: string, platform: NodeJS.Platform): SettingsResult<string> {
  if (!isRootedPath(override, platform)) {
    const relativeResult: SettingsResult<string> = {
      isOk: false,
      error: {
        file: "environment",
        key: HOME_VARIABLE,
        reason: `"${override}" is a relative path`,
        fix: `set ${HOME_VARIABLE} to an absolute folder path, or unset it to use the default folder`,
      },
    };

    return relativeResult;
  }

  const overrideResult: SettingsResult<string> = {
    isOk: true,
    value: selectPathStyle(platform).normalize(override),
  };

  return overrideResult;
}

function resolveConfigBase(host: SettingsHost, pathStyle: PathStyle): string {
  const { env, platform, homeDirectory } = host;

  if (platform === "win32") {
    const appData = isRootedPath(env.APPDATA, platform)
      ? env.APPDATA
      : pathStyle.join(homeDirectory, "AppData", "Roaming");

    return appData;
  }

  if (platform === "darwin") {
    const applicationSupport = pathStyle.join(homeDirectory, "Library", "Application Support");

    return applicationSupport;
  }

  const xdgConfigHome = env.XDG_CONFIG_HOME;
  const configBase = isRootedPath(xdgConfigHome, platform)
    ? xdgConfigHome
    : pathStyle.join(homeDirectory, ".config");

  return configBase;
}

function isRootedPath(
  candidate: string | undefined,
  platform: NodeJS.Platform,
): candidate is string {
  if (candidate === undefined) {
    return false;
  }

  const isRooted =
    platform === "win32" ? WINDOWS_ROOTED_PATH.test(candidate) : path.posix.isAbsolute(candidate);

  return isRooted;
}

function selectPathStyle(platform: NodeJS.Platform): PathStyle {
  const pathStyle = platform === "win32" ? path.win32 : path.posix;

  return pathStyle;
}

function currentSettingsHost(): SettingsHost {
  const host = { env: process.env, platform: process.platform, homeDirectory: os.homedir() };

  return host;
}

export type { SettingsHost };
export { currentSettingsHost, resolveSettingsDir };
