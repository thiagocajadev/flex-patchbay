import {
  type Autostart,
  type AutostartChange,
  type AutostartState,
  describeCommandFailure,
  type ServiceLaunch,
} from "./autostart.contract.ts";

// why: an app shortcut is switched on and off like Start with the system, so it answers in the same shapes and the page and CLI reuse their wording
type Launcher = Autostart;
type LauncherState = AutostartState;
type LauncherChange = AutostartChange;

type LauncherLaunch = ServiceLaunch & { iconFolder: string };

const LAUNCHER_NAME = "flex-patchbay";
const LAUNCHER_DESCRIPTION = "Start flex-patchbay and open its settings page";

function describeLauncherFailure(place: string, error: unknown): LauncherChange {
  const failed: LauncherChange = {
    isOk: false,
    reason: `the app shortcut at ${place} could not be changed (${describeCommandFailure(error)})`,
    fix: `check that ${place} can be written`,
  };

  return failed;
}

function composeLauncherChange(
  value: LauncherState,
  desktopFailure: string | undefined,
): LauncherChange {
  const change: LauncherChange =
    desktopFailure === undefined ? { isOk: true, value } : { isOk: true, value, desktopFailure };

  return change;
}

function composeLauncherArguments(launch: LauncherLaunch): string[] {
  const args = [launch.nodePath, launch.cliFile, "--port", String(launch.port)];

  return args;
}

export type { Launcher, LauncherChange, LauncherLaunch, LauncherState };
export {
  composeLauncherArguments,
  composeLauncherChange,
  describeLauncherFailure,
  LAUNCHER_DESCRIPTION,
  LAUNCHER_NAME,
};
