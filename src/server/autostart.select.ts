import {
  type Autostart,
  type CommandRunner,
  runCommand,
  type ServiceLaunch,
} from "./autostart.contract.ts";
import { createUnixAutostart } from "./autostart.unix.ts";
import { createWindowsAutostart } from "./autostart.windows.ts";
import { detectInstall, type InstallKind } from "./install.detect.ts";
import { gateOnGlobalInstall, rememberInstall } from "./install.gate.ts";

type AutostartOptions = {
  platform: NodeJS.Platform;
  homeDirectory: string;
  environment: Readonly<Record<string, string | undefined>>;
  launch: ServiceLaunch;
  runner?: CommandRunner;
  detect?: () => Promise<InstallKind>;
};

const UNSUPPORTED_REASON = "starting with the system is not supported on this platform";

function createAutostart(options: AutostartOptions): Autostart {
  const runner = options.runner ?? runCommand;
  const autostart = gateOnGlobalInstall({
    platformSwitch: selectPlatformAutostart(options, runner),
    findInstall: rememberInstall(options.detect ?? (() => detectInstall(runner))),
    unsupportedReason: UNSUPPORTED_REASON,
    enableCommand: "flex-patchbay autostart on",
  });

  return autostart;
}

function selectPlatformAutostart(
  options: AutostartOptions,
  runner: CommandRunner,
): Autostart | undefined {
  if (options.platform === "win32") {
    const windows = createWindowsAutostart({ runner, launch: options.launch });

    return windows;
  }

  if (options.platform === "darwin" || options.platform === "linux") {
    const unix = createUnixAutostart({ ...options, platform: options.platform, runner });

    return unix;
  }

  return undefined;
}

export type { AutostartOptions };
export { createAutostart };
