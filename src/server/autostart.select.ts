import {
  type Autostart,
  type AutostartChange,
  type AutostartState,
  type CommandRunner,
  INSTALL_COMMAND,
  runCommand,
  type ServiceLaunch,
} from "./autostart.contract.ts";
import { createUnixAutostart } from "./autostart.unix.ts";
import { createWindowsAutostart } from "./autostart.windows.ts";
import { detectInstall, type InstallKind } from "./install.detect.ts";

type AutostartOptions = {
  platform: NodeJS.Platform;
  homeDirectory: string;
  environment: Readonly<Record<string, string | undefined>>;
  launch: ServiceLaunch;
  runner?: CommandRunner;
  detect?: () => Promise<InstallKind>;
};

const NOT_GLOBAL_REASON =
  "flex-patchbay is not installed globally, and the folder it runs from (an npx cache or a checkout) can be cleared or moved";
const UNSUPPORTED_REASON = "starting with the system is not supported on this platform";

// why: the install check runs npm once per process, and only when the state is first asked
function createAutostart(options: AutostartOptions): Autostart {
  const runner = options.runner ?? runCommand;
  const platformAutostart = selectPlatformAutostart(options, runner);
  let install: Promise<InstallKind> | undefined;
  const findInstall = () => {
    install ??= (options.detect ?? (() => detectInstall(runner)))();

    return install;
  };

  const read = async (): Promise<AutostartState> => {
    if (platformAutostart === undefined) {
      return unavailable(UNSUPPORTED_REASON);
    }

    const install = await findInstall();
    const state =
      install === "global" ? await platformAutostart.read() : unavailable(NOT_GLOBAL_REASON);

    return state;
  };

  const enable = async (): Promise<AutostartChange> => {
    const current = await read();
    const changed =
      current.state === "unavailable" || platformAutostart === undefined
        ? refuseBlocked(current)
        : await platformAutostart.enable();

    return changed;
  };

  const disable = async (): Promise<AutostartChange> => {
    const changed =
      platformAutostart === undefined
        ? refuseBlocked(unavailable(UNSUPPORTED_REASON))
        : await platformAutostart.disable();

    return changed;
  };

  const autostart: Autostart = { read, enable, disable };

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

function unavailable(reason: string): AutostartState {
  const state: AutostartState = { state: "unavailable", reason, installCommand: INSTALL_COMMAND };

  return state;
}

function refuseBlocked(blocked: AutostartState): AutostartChange {
  const reason = blocked.state === "unavailable" ? blocked.reason : "autostart is unavailable";
  const refused: AutostartChange = {
    isOk: false,
    reason,
    fix: `install it with "${INSTALL_COMMAND}", then run "flex-patchbay autostart on"`,
  };

  return refused;
}

export type { AutostartOptions };
export { createAutostart };
