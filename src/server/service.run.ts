import { composePageEntry } from "./access.page.ts";
import { type Listening, type ListenOptions, listenApp } from "./app.server.ts";
import type { Autostart, AutostartState } from "./autostart.contract.ts";
import type { Launcher } from "./launcher.contract.ts";
import type { ServiceControl } from "./service.api.ts";
import type { ServiceLog } from "./service.log.ts";
import { removePidRecord, type ServiceMode, writePidRecord } from "./service.pid.ts";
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
  listen?: (options: ListenOptions) => Promise<Listening>;
  now?: () => Date;
};

type RunningService =
  | { isOk: true; address: string; stop: () => Promise<void>; mintPageCode: () => string }
  | { isOk: false; reason: string; fix: string };

const STATUS_SCREEN_PATH = "/#/status";

// why: the pid record is written only after the bind, so `stop` and a version restart never find a record for a proxy that failed to listen
async function runService(options: ServiceRunOptions): Promise<RunningService> {
  const startedAt = (options.now ?? (() => new Date()))().toISOString();

  // why: the first read runs npm to find the install, so it starts now and /api/server, the tray and the probe find it ready
  void options.autostart.read();
  let tray: Tray | undefined;
  const service: ServiceControl = {
    pid: options.pid,
    mode: options.mode,
    startedAt,
    autostart: options.autostart,
    onAutostartChange: (state) => {
      tray?.showAutostart(state.state);
      void options.log.write("autostart.change", `start with the system is now ${state.state}`);
    },
    shortcut: options.shortcut,
    onShortcutChange: (state) => {
      void options.log.write("shortcut.change", `the app shortcut is now ${state.state}`);
    },
  };
  const listening = await (options.listen ?? listenApp)({
    settingsDirectory: options.settingsDirectory,
    version: options.version,
    port: options.port,
    service,
    log: options.log,
    refreshesHarnessesOnStart: true,
  });

  if (!listening.isOk) {
    await options.log.write("service.failed", `${listening.reason}. Fix: ${listening.fix}`);
    return listening;
  }

  const stop = createStopper(options, listening, () => tray);

  await recordStart(options, listening.address, startedAt);
  tray = options.startTray?.({
    onCommand: (command) =>
      answerTrayCommand(command, {
        options,
        service,
        stop,
        address: listening.address,
        mintPageCode: listening.mintPageCode,
        refreshTray: (state) => tray?.showAutostart(state),
      }),
    onFailure: (reason) => void options.log.write("tray.failed", reason),
  });
  void showCurrentAutostart(tray, options.autostart);
  const running: RunningService = {
    isOk: true,
    address: listening.address,
    stop,
    mintPageCode: listening.mintPageCode,
  };

  return running;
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

// why: Quit in the tray, a signal and the CLI stop can arrive together, so the stop runs once
function createStopper(
  options: ServiceRunOptions,
  listening: Extract<Listening, { isOk: true }>,
  currentTray: () => Tray | undefined,
): () => Promise<void> {
  let stopping: Promise<void> | undefined;

  const stop = () => {
    stopping ??= (async () => {
      currentTray()?.close();
      await listening.close();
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

type TrayContext = {
  options: ServiceRunOptions;
  service: ServiceControl;
  stop: () => Promise<void>;
  address: string;
  mintPageCode: () => string;
  refreshTray: (state: AutostartState["state"]) => void;
};

// why: the tray runs inside the service, so it mints the page's one-time code itself and never holds the token
function answerTrayCommand(command: TrayCommand, context: TrayContext): void {
  const { options, address, mintPageCode } = context;
  const openWithCode = (target: string) =>
    options.openPage(composePageEntry(target, mintPageCode()));
  const actions: Record<TrayCommand, () => void> = {
    open: () => openWithCode(address),
    status: () => openWithCode(`${address}${STATUS_SCREEN_PATH}`),
    menu: () => void refreshTrayState(context),
    "autostart on": () => void switchAutostart(true, context),
    "autostart off": () => void switchAutostart(false, context),
    quit: () => void context.stop(),
  };

  actions[command]();
}

async function switchAutostart(enabled: boolean, context: TrayContext): Promise<void> {
  const { autostart } = context.options;
  const changed = enabled ? await autostart.enable() : await autostart.disable();

  if (changed.isOk) {
    context.service.onAutostartChange(changed.value);
    return;
  }

  await context.options.log.write("autostart.change", `${changed.reason}. Fix: ${changed.fix}`);
  const current = await autostart.read();

  context.refreshTray(current.state);
}

// why: the CLI or the page may have changed the entry since the tray last heard, so each opened menu reads it again
async function refreshTrayState(context: TrayContext): Promise<void> {
  const current = await context.options.autostart.read();

  context.refreshTray(current.state);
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
