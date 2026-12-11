import type { Listening } from "./app.server.ts";
import type { LaunchResult } from "./service.launch.ts";
import type { ServiceLog } from "./service.log.ts";
import { removePidRecord } from "./service.pid.ts";
import type { Tray } from "./tray.windows.ts";

type OpenListening = Extract<Listening, { isOk: true }>;

// why: a restart whose successor fails listens again, so the stop, the tray and a later restart read the listener and tray in place now, not those of the first start
type ServiceState = {
  listening?: OpenListening;
  tray?: Tray;
  isRestarting: boolean;
  isStopping: boolean;
};

type RestartPlace = {
  state: ServiceState;
  settingsDirectory: string;
  version: string;
  pid: number;
  log: ServiceLog;
  relaunch: (port: number) => Promise<LaunchResult>;
  listenAgain: (port: number) => Promise<Listening>;
  resume: (listening: OpenListening) => Promise<void>;
  onStopped: () => void;
};

// why: the tray and the page can ask at the same moment, and a stop may already be under way, so only one restart runs and never after a stop
async function restartWhenRunning(place: RestartPlace): Promise<void> {
  const { state } = place;
  const listening = state.listening;

  if (listening === undefined || state.isRestarting || state.isStopping) {
    return;
  }

  state.isRestarting = true;
  const port = Number(new URL(listening.address).port);

  try {
    await restartService(place, port);
  } catch (error) {
    await recoverFromRestartError(place, port, error);
  }
}

// why: the port is released before the successor binds it, and a successor that fails gets the port back here, so a restart never leaves the proxy stopped (SPEC)
async function restartService(place: RestartPlace, port: number): Promise<void> {
  await place.log.write(
    "service.restart",
    `restarting flex-patchbay ${place.version} (pid ${place.pid})`,
  );
  await releasePort(place);
  const launched = await place.relaunch(port);

  if (launched.isOk) {
    await place.log.write(
      "service.restart",
      `pid ${launched.pid} took over at ${launched.address}; pid ${place.pid} stops`,
    );
    place.onStopped();
    return;
  }

  await place.log.write(
    "service.failed",
    `the restart did not start a new proxy: ${launched.reason}. Fix: ${launched.fix}`,
  );
  await takePortBack(place, port);
}

async function releasePort(place: RestartPlace): Promise<void> {
  const { state } = place;

  state.tray?.close();
  state.tray = undefined;
  await state.listening?.close();
  state.listening = undefined;
  await removePidRecord(place.settingsDirectory, place.pid);
}

// why: a stop that arrived during the restart already ran its end, so the port is not taken back, and a listener opened while it arrived is closed again
async function takePortBack(place: RestartPlace, port: number): Promise<void> {
  const { state } = place;

  if (state.isStopping) {
    return;
  }

  const listening = await place.listenAgain(port);

  if (listening.isOk && state.isStopping) {
    await listening.close();
    return;
  }

  if (!listening.isOk) {
    await place.log.write(
      "service.failed",
      `the port was not taken back after a failed restart: ${listening.reason}. Fix: ${listening.fix}`,
    );
    place.onStopped();
    return;
  }

  state.listening = listening;
  await place.resume(listening);
  state.isRestarting = false;
}

// why: an error after the port was released would leave a live process that listens nowhere, so it takes the port back, or stops when even that fails
async function recoverFromRestartError(
  place: RestartPlace,
  port: number,
  error: unknown,
): Promise<void> {
  await place.log.write("service.failed", `the restart stopped: ${String(error)}`);

  if (place.state.listening !== undefined) {
    place.state.isRestarting = false;
    return;
  }

  await takePortBack(place, port).catch(() => place.onStopped());
}

export type { OpenListening, RestartPlace, ServiceState };
export { restartWhenRunning };
