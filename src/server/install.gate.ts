import {
  type Autostart,
  type AutostartChange,
  type AutostartState,
  INSTALL_COMMAND,
} from "./autostart.contract.ts";
import type { InstallKind } from "./install.detect.ts";

type InstallGate = {
  platformSwitch: Autostart | undefined;
  findInstall: () => Promise<InstallKind>;
  unsupportedReason: string;
  enableCommand: string;
};

const NOT_GLOBAL_REASON =
  "flex-patchbay is not installed globally, and the folder it runs from (an npx cache or a checkout) can be cleared or moved";

// why: an entry the system keeps must point at a folder that stays put, so only a global install or an `npm link` may turn one on; turning one off is always allowed
function gateOnGlobalInstall(gate: InstallGate): Autostart {
  const { platformSwitch } = gate;

  const read = async (): Promise<AutostartState> => {
    if (platformSwitch === undefined) {
      return unavailable(gate.unsupportedReason);
    }

    const install = await gate.findInstall();
    const state =
      install === "elsewhere" ? unavailable(NOT_GLOBAL_REASON) : await platformSwitch.read();

    return state;
  };

  const enable = async (): Promise<AutostartChange> => {
    const current = await read();
    const changed =
      current.state === "unavailable" || platformSwitch === undefined
        ? refuseBlocked(current, gate.enableCommand)
        : await platformSwitch.enable();

    return changed;
  };

  const disable = async (): Promise<AutostartChange> => {
    const changed =
      platformSwitch === undefined
        ? refuseBlocked(unavailable(gate.unsupportedReason), gate.enableCommand)
        : await platformSwitch.disable();

    return changed;
  };

  const gated: Autostart = { read, enable, disable };

  return gated;
}

function unavailable(reason: string): AutostartState {
  const state: AutostartState = { state: "unavailable", reason, installCommand: INSTALL_COMMAND };

  return state;
}

function refuseBlocked(blocked: AutostartState, enableCommand: string): AutostartChange {
  const reason = blocked.state === "unavailable" ? blocked.reason : "this entry is unavailable";
  const refused: AutostartChange = {
    isOk: false,
    reason,
    fix: `install it with "${INSTALL_COMMAND}", then run "${enableCommand}"`,
  };

  return refused;
}

// why: the install check runs npm once per process, and only when a state is first asked
function rememberInstall(detect: () => Promise<InstallKind>): () => Promise<InstallKind> {
  let install: Promise<InstallKind> | undefined;
  const findInstall = () => {
    install ??= detect();

    return install;
  };

  return findInstall;
}

export type { InstallGate };
export { gateOnGlobalInstall, rememberInstall };
