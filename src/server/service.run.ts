import {
  composePageEntry,
  createPageAccess,
  type PageAccess,
  type PageSessionRecord,
} from "./access.page.ts";
import { type Listening, type ListenOptions, listenApp } from "./app.server.ts";
import type { Autostart, AutostartState } from "./autostart.contract.ts";
import type { InstallKind } from "./install.detect.ts";
import type { Launcher } from "./launcher.contract.ts";
import { createSystemCredentialStore } from "./secret.credentials.ts";
import type { ServiceControl } from "./service.api.ts";
import type { LaunchResult } from "./service.launch.ts";
import type { ServiceLog } from "./service.log.ts";
import { removePidRecord, type ServiceMode, writePidRecord } from "./service.pid.ts";
import { type RestartPlace, restartWhenRunning, type ServiceState } from "./service.restart.ts";
import { createShortcutOfferStore } from "./shortcut.offer.ts";
import type { Tray, TrayCommand } from "./tray.windows.ts";
import { createUpdateChoicesStore } from "./update.choices.ts";
import type { ProvenanceCheck } from "./update.provenance.ts";
import { createUpdateRecord } from "./update.record.ts";
import type { RegistryAnswer } from "./update.registry.ts";
import { createUpdateService, type UpdateFacts, type UpdateService } from "./update.service.ts";

type TrayStarter = (options: {
  onCommand: (command: TrayCommand) => void;
  onFailure: (reason: string) => void;
}) => Tray;

type UpdaterLaunch = {
  port: number;
  sessions: PageSessionRecord[];
  version: string;
  afterPid: number;
};

type UpdateWiring = {
  environment: Readonly<Record<string, string | undefined>>;
  findInstall: () => Promise<InstallKind>;
  findLatest: () => Promise<RegistryAnswer>;
  verifyProvenance: (version: string) => Promise<ProvenanceCheck>;
  // why: present only in service mode; the update process takes this proxy's port and page sessions, as a restart's successor does
  launchUpdater?: (launch: UpdaterLaunch) => Promise<LaunchResult>;
};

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
  update?: UpdateWiring;
};

type RunningService =
  | { isOk: true; address: string; stop: () => Promise<void>; mintPageCode: () => string }
  | { isOk: false; reason: string; fix: string };

type ServiceContext = {
  options: ServiceRunOptions;
  service: ServiceControl;
  updates?: UpdateService;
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
  const updates = createUpdates(options, state, () => context);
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
    updates,
  };
  const listening = await listenService(options, { service, pageAccess, port: options.port });

  if (!listening.isOk) {
    await options.log.write("service.failed", `${listening.reason}. Fix: ${listening.fix}`);
    return listening;
  }

  state.listening = listening;
  const stop = createStopper(options, state, updates);

  context = { options, service, updates, state, pageAccess, startedAt, stop };
  await recordStart(options, listening.address, startedAt);
  openTray(context);
  updates?.start();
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
    credentialStore: createSystemCredentialStore(),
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
  void showCurrentUpdate(state.tray, context.updates);
}

// why: Quit in the tray, a signal and the CLI stop can arrive together, so the stop runs once
function createStopper(
  options: ServiceRunOptions,
  state: ServiceState,
  updates: UpdateService | undefined,
): () => Promise<void> {
  let stopping: Promise<void> | undefined;

  const stop = () => {
    stopping ??= (async () => {
      state.isStopping = true;
      updates?.stop();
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
  const { relaunch } = context.options;

  if (relaunch === undefined) {
    return undefined;
  }

  const place = composeSuccession(context, (port) =>
    relaunch(port, context.pageAccess.listSessions()),
  );

  return place;
}

function composeSuccession(
  context: ServiceContext,
  relaunch: (port: number) => Promise<LaunchResult>,
): RestartPlace {
  const { options, state } = context;
  const place: RestartPlace = {
    state,
    settingsDirectory: options.settingsDirectory,
    version: options.version,
    pid: options.pid,
    log: options.log,
    relaunch,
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

function createUpdates(
  options: ServiceRunOptions,
  state: ServiceState,
  findContext: () => ServiceContext | undefined,
): UpdateService | undefined {
  const { update } = options;

  if (update === undefined) {
    return undefined;
  }

  const updates = createUpdateService({
    version: options.version,
    mode: options.mode,
    findInstall: update.findInstall,
    choices: createUpdateChoicesStore(options.settingsDirectory, update.environment),
    record: createUpdateRecord(options.settingsDirectory),
    findLatest: update.findLatest,
    verifyProvenance: update.verifyProvenance,
    countInFlight: () => state.listening?.countInFlight() ?? 0,
    handOff: (version) => handOffToUpdater(findContext(), version),
    log: options.log,
    onLatestChange: () => void showCurrentUpdate(state.tray, findContext()?.updates),
    now: options.now,
  });

  return updates;
}

// why: the update reuses the restart's succession, so the port is released, the page sessions travel over IPC and a process that does not start gives the port back; the old proxy then exits and frees the keyring's .node (plan decision 2)
async function handOffToUpdater(
  context: ServiceContext | undefined,
  version: string,
): Promise<boolean> {
  const launchUpdater = context?.options.update?.launchUpdater;

  if (context === undefined || launchUpdater === undefined || context.state.isRestarting) {
    return false;
  }

  const place = composeSuccession(context, (port) =>
    launchUpdater({
      port,
      sessions: context.pageAccess.listSessions(),
      version,
      afterPid: context.options.pid,
    }),
  );

  await restartWhenRunning(place);
  const isHandedOff = context.state.listening === undefined;

  return isHandedOff;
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
    update: () => void context.updates?.apply(),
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
  await showCurrentUpdate(context.state.tray, context.updates);
}

// why: the tray offers "Update to X.Y.Z" only while a click would install something
async function showCurrentUpdate(
  tray: Tray | undefined,
  updates: UpdateService | undefined,
): Promise<void> {
  if (tray === undefined || updates === undefined) {
    return;
  }

  const facts = await updates.read();

  tray.showUpdate(findOfferedVersion(facts));
}

function findOfferedVersion(facts: UpdateFacts): string | undefined {
  const isOffered =
    facts.state === "available" || facts.state === "failed" || facts.reason === "soak";
  const offered = isOffered ? facts.latest?.version : undefined;

  return offered;
}

async function showCurrentAutostart(tray: Tray | undefined, autostart: Autostart): Promise<void> {
  if (tray === undefined) {
    return;
  }

  const current: AutostartState = await autostart.read();

  tray.showAutostart(current.state);
}

export type { RunningService, ServiceRunOptions, TrayStarter, UpdaterLaunch, UpdateWiring };
export { runService, STATUS_SCREEN_PATH };
