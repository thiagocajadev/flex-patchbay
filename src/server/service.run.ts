import {
  composePageEntry,
  createPageAccess,
  type PageAccess,
  type PageSessionRecord,
} from "./access.page.ts";
import { type Listening, type ListenOptions, listenApp } from "./app.server.ts";
import type { Autostart, AutostartState } from "./autostart.contract.ts";
import type { Launcher } from "./launcher.contract.ts";
import type { ServiceControl } from "./service.api.ts";
import type { LaunchResult } from "./service.launch.ts";
import type { ServiceLog } from "./service.log.ts";
import { removePidRecord, type ServiceMode, writePidRecord } from "./service.pid.ts";
import { type RestartPlace, restartWhenRunning, type ServiceState } from "./service.restart.ts";
import { createShortcutOfferStore } from "./shortcut.offer.ts";
import type { Tray, TrayCommand } from "./tray.windows.ts";

type TrayStarter = (options: {
  onCommand: (command: TrayCommand) => void;
  onFailure: (reason: string) => void;
}) => Tray;

type ServiceRunOptions = {
  settingsDirectory: string;
  version: string;
  port: number;
  mode: ServiceMode;
  pid: number;
  autostart: Autostart;
  shortcut?: Launcher;
  log: ServiceLog;
  openPage: (address: string) => void;
  onStopped: () => void;
  startTray?: TrayStarter;
  // why: the successor is started from this process's own CLI file, so a rebuilt dist/ under npm link, or a new global version, is what runs after a restart
  relaunch?: (port: number, sessions: PageSessionRecord[]) => Promise<LaunchResult>;
  // why: one page access for the life of this process, so a restart whose successor fails keeps the page signed in
  pageAccess?: PageAccess;
  listen?: (options: ListenOptions) => Promise<Listening>;
  now?: () => Date;
};

type RunningService =
  | { isOk: true; address: string; stop: () => Promise<void>; mintPageCode: () => string }
  | { isOk: false; reason: string; fix: string };

type ServiceContext = {
  options: ServiceRunOptions;
  service: ServiceControl;
  state: ServiceState;
  pageAccess: PageAccess;
  startedAt: string;
  stop: () => Promise<void>;
};

const STATUS_SCREEN_PATH = "/#/status";

// why: the pid record is written only after the bind, so `stop` and a version restart never find a record for a proxy that failed to listen
async function runService(options: ServiceRunOptions): Promise<RunningService> {
  const startedAt = (options.now ?? (() => new Date()))().toISOString();

  // why: the first read runs npm to find the install, so it starts now and /api/server, the tray and the probe find it ready
  void options.autostart.read();
  const state: ServiceState = { isRestarting: false, isStopping: false };
  const pageAccess = options.pageAccess ?? createPageAccess();
  let context: ServiceContext | undefined;
  const shortcutOffer = createShortcutOfferStore(options.settingsDirectory);
  const canRestart = options.mode === "service" && options.relaunch !== undefined;
  const service: ServiceControl = {
    pid: options.pid,
    mode: options.mode,
    startedAt,
    autostart: options.autostart,
    onAutostartChange: (changed) => {
      state.tray?.showAutostart(changed.state);
      void options.log.write("autostart.change", `start with the system is now ${changed.state}`);
    },
    restart: canRestart ? () => void restartWhenReady(context) : undefined,
    shortcut: options.shortcut,
    onShortcutChange: (state) => {
      void shortcutOffer.answer();
      void options.log.write("shortcut.change", `the app shortcut is now ${state.state}`);
    },
    shortcutOffer,
  };
  const listening = await listenService(options, { service, pageAccess, port: options.port });

  if (!listening.isOk) {
    await options.log.write("service.failed", `${listening.reason}. Fix: ${listening.fix}`);
    return listening;
  }

  state.listening = listening;
  const stop = createStopper(options, state);

  context = { options, service, state, pageAccess, startedAt, stop };
  await recordStart(options, listening.address, startedAt);
  openTray(context);
  const running: RunningService = {
    isOk: true,
    address: listening.address,
    stop,
    mintPageCode: pageAccess.mintCode,
  };

  return running;
}

type ListenPlace = { service: ServiceControl; pageAccess: PageAccess; port: number };

function listenService(options: ServiceRunOptions, place: ListenPlace): Promise<Listening> {
  const { service, pageAccess, port } = place;
  const listening = (options.listen ?? listenApp)({
    settingsDirectory: options.settingsDirectory,
    version: options.version,
    port,
    service,
    pageAccess,
    log: options.log,
    refreshesHarnessesOnStart: true,
  });

  return listening;
}

async function recordStart(
  options: ServiceRunOptions,
  address: string,
  startedAt: string,
): Promise<void> {
  const port = Number(new URL(address).port);
  const written = await writePidRecord(options.settingsDirectory, {
    pid: options.pid,
    port,
    version: options.version,
    mode: options.mode,
    startedAt,
  });

  if (!written.isOk) {
    await options.log.write("service.failed", `proxy.pid was not written: ${written.error.reason}`);
  }

  await options.log.write(
    "service.start",
    `flex-patchbay ${options.version} (${options.mode}, pid ${options.pid}) listening on ${address}`,
  );
}

function openTray(context: ServiceContext): void {
  const { options, state } = context;

  state.tray = options.startTray?.({
    onCommand: (command) => answerTrayCommand(command, context),
    onFailure: (reason) => void options.log.write("tray.failed", reason),
  });
  void showCurrentAutostart(state.tray, options.autostart);
}

// why: Quit in the tray, a signal and the CLI stop can arrive together, so the stop runs once
function createStopper(options: ServiceRunOptions, state: ServiceState): () => Promise<void> {
  let stopping: Promise<void> | undefined;

  const stop = () => {
    stopping ??= (async () => {
      state.isStopping = true;
      state.tray?.close();
      await state.listening?.close();
      await removePidRecord(options.settingsDirectory, options.pid);
      await options.log.write(
        "service.stop",
        `flex-patchbay ${options.version} (pid ${options.pid}) stopped`,
      );
      options.onStopped();
    })();

    return stopping;
  };

  return stop;
}

function restartWhenReady(context: ServiceContext | undefined): Promise<void> {
  const place = context === undefined ? undefined : composeRestartPlace(context);
  const restarted = place === undefined ? Promise.resolve() : restartWhenRunning(place);

  return restarted;
}

function composeRestartPlace(context: ServiceContext): RestartPlace | undefined {
  const { options, state } = context;
  const { relaunch } = options;

  if (relaunch === undefined) {
    return undefined;
  }

  const place: RestartPlace = {
    state,
    settingsDirectory: options.settingsDirectory,
    version: options.version,
    pid: options.pid,
    log: options.log,
    relaunch: (port) => relaunch(port, context.pageAccess.listSessions()),
    listenAgain: (port) =>
      listenService(options, { service: context.service, pageAccess: context.pageAccess, port }),
    resume: async (listening) => {
      await recordStart(options, listening.address, context.startedAt);
      openTray(context);
    },
    onStopped: options.onStopped,
  };

  return place;
}

function answerTrayCommand(command: TrayCommand, context: ServiceContext): void {
  const { options, state } = context;
  const address = state.listening?.address;

  if (address === undefined) {
    return;
  }

  const openWithCode = (target: string) =>
    options.openPage(composePageEntry(target, context.pageAccess.mintCode()));
  const actions: Record<TrayCommand, () => void> = {
    open: () => openWithCode(address),
    status: () => openWithCode(`${address}${STATUS_SCREEN_PATH}`),
    menu: () => void refreshTrayState(context),
    "autostart on": () => void switchAutostart(true, context),
    "autostart off": () => void switchAutostart(false, context),
    restart: () => context.service.restart?.(),
    quit: () => void context.stop(),
  };

  actions[command]();
}

async function switchAutostart(enabled: boolean, context: ServiceContext): Promise<void> {
  const { autostart } = context.options;
  const changed = enabled ? await autostart.enable() : await autostart.disable();

  if (changed.isOk) {
    context.service.onAutostartChange(changed.value);
    return;
  }

  await context.options.log.write("autostart.change", `${changed.reason}. Fix: ${changed.fix}`);
  const current = await autostart.read();

  context.state.tray?.showAutostart(current.state);
}

// why: the CLI or the page may have changed the entry since the tray last heard, so each opened menu reads it again
async function refreshTrayState(context: ServiceContext): Promise<void> {
  const current = await context.options.autostart.read();

  context.state.tray?.showAutostart(current.state);
}

async function showCurrentAutostart(tray: Tray | undefined, autostart: Autostart): Promise<void> {
  if (tray === undefined) {
    return;
  }

  const current: AutostartState = await autostart.read();

  tray.showAutostart(current.state);
}

export type { RunningService, ServiceRunOptions, TrayStarter };
export { runService, STATUS_SCREEN_PATH };
