import { type CommandRunner, runCommand } from "./autostart.contract.ts";
import { detectInstall, type InstallKind } from "./install.detect.ts";
import { gateOnGlobalInstall, rememberInstall } from "./install.gate.ts";
import type { Launcher, LauncherLaunch } from "./launcher.contract.ts";
import { createUnixLauncher } from "./launcher.unix.ts";
import { createWindowsLauncher } from "./launcher.windows.ts";

type LauncherOptions = {
  platform: NodeJS.Platform;
  homeDirectory: string;
  environment: Readonly<Record<string, string | undefined>>;
  launch: LauncherLaunch;
  runner?: CommandRunner;
  detect?: () => Promise<InstallKind>;
};

const UNSUPPORTED_REASON = "an app shortcut is not supported on this platform";

function createLauncher(options: LauncherOptions): Launcher {
  const runner = options.runner ?? runCommand;
  const launcher = gateOnGlobalInstall({
    platformSwitch: selectPlatformLauncher(options, runner),
    findInstall: rememberInstall(options.detect ?? (() => detectInstall(runner))),
    unsupportedReason: UNSUPPORTED_REASON,
    enableCommand: "flex-patchbay shortcut on",
  });

  return launcher;
}

function selectPlatformLauncher(
  options: LauncherOptions,
  runner: CommandRunner,
): Launcher | undefined {
  if (options.platform === "win32") {
    const windows = createWindowsLauncher({ ...options, runner });

    return windows;
  }

  if (options.platform === "darwin" || options.platform === "linux") {
    const unix = createUnixLauncher({ ...options, platform: options.platform, runner });

    return unix;
  }

  return undefined;
}

export type { LauncherOptions };
export { createLauncher };
