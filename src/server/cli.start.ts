#!/usr/bin/env node

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { requestPageEntry } from "./access.client.ts";
import { CODE_PARAMETER, composePageEntry, createPageAccess } from "./access.page.ts";
import { readAccessToken } from "./access.token.ts";
import { type Autostart, runCommand } from "./autostart.contract.ts";
import { createAutostart } from "./autostart.select.ts";
import { openPageReporting } from "./browser.open.ts";
import { type CliCommand, parseCliCommand, readPackageVersion } from "./cli.parse.ts";
import {
  type CliReply,
  type CliServiceDependencies,
  checkBeforeForeground,
  printStatus,
  startInBackground,
  stopRunning,
  switchAutomaticUpdates,
  switchSystemEntry,
  updateNow,
} from "./cli.service.ts";
import { detectInstall } from "./install.detect.ts";
import { rememberInstall } from "./install.gate.ts";
import type { Launcher } from "./launcher.contract.ts";
import { createLauncher } from "./launcher.select.ts";
import { createSystemKeychain } from "./secret.keychain.ts";
import { createSecretVault } from "./secret.vault.ts";
import { receivePageSessions, tellParent } from "./service.channel.ts";
import { composeHandoff, type HandoffMessage } from "./service.handoff.ts";
import { type LaunchResult, launchService } from "./service.launch.ts";
import { createServiceLog, logFilePath, type ServiceLog } from "./service.log.ts";
import { readPidRecord } from "./service.pid.ts";
import { probePort } from "./service.probe.ts";
import { runService, type UpdaterLaunch } from "./service.run.ts";
import { formatSettingsError } from "./settings.contract.ts";
import { currentSettingsHost, resolveSettingsDir } from "./settings.resolve.ts";
import { createSettingsService } from "./settings.service.ts";
import { startTray } from "./tray.windows.ts";
import { AFTER_PID_FLAG, APPLY_FLAG } from "./update.apply.ts";
import { createUpdateChoicesStore } from "./update.choices.ts";
import { askProxyToUpdate } from "./update.client.ts";
import { createProvenanceDependencies, verifyProvenance } from "./update.provenance.ts";
import { findLatestVersion } from "./update.registry.ts";

type CliPlace = { directory: string; version: string; port: number };

type InProcessStart = {
  mode: "foreground" | "service";
  shouldOpen: boolean;
  shouldAdoptSessions: boolean;
};

const CLI_FILE = fileURLToPath(import.meta.url);
// why: the same extension as this file, so a checkout run from src/ and the published dist/ each start their own copy
const UPDATE_FILE = path.join(path.dirname(CLI_FILE), `update.apply${path.extname(CLI_FILE)}`);
// why: the icons ship with the page in dist/web, and the same path holds from src/server and dist/server
const ICON_FOLDER = fileURLToPath(new URL("../../dist/web/icons/", import.meta.url));
// why: Start with the system and the app shortcut ask the same question, so npm runs once per process
const findInstall = rememberInstall(() => detectInstall(runCommand));
const LAUNCH_FOLDER = "launch";
const TRAY_ICON = "flex-patchbay.ico";
const EXIT_OK = 0;
const EXIT_FAILURE = 1;

async function startCli(argv: readonly string[]): Promise<void> {
  const command = parseCliCommand(argv, process.env);

  await dispatchCommand(command);
}

async function dispatchCommand(command: CliCommand): Promise<void> {
  if (command.kind === "reply") {
    writeReply(command.reply);
    return;
  }

  const directory = resolveSettingsDir(currentSettingsHost());

  if (!directory.isOk) {
    writeReply({ exitCode: EXIT_FAILURE, text: formatSettingsError(directory.error) });
    return;
  }

  const place: CliPlace = {
    directory: directory.value,
    version: readPackageVersion(),
    port: command.port,
  };

  if (command.kind === "start" && command.mode === "service") {
    await runInProcess(place, {
      mode: command.mode,
      shouldOpen: command.shouldOpen,
      shouldAdoptSessions: command.shouldAdoptSessions === true,
    });
    return;
  }

  const dependencies = await createCliDependencies(place);
  const reply = await answerCommand(command, place, dependencies);

  if (reply !== undefined) {
    writeReply(reply);
  }
}

async function answerCommand(
  command: Exclude<CliCommand, { kind: "reply" }>,
  place: CliPlace,
  dependencies: CliServiceDependencies,
): Promise<CliReply | undefined> {
  switch (command.kind) {
    case "start":
      if (command.mode === "background") {
        return startInBackground(place.port, command.shouldOpen, dependencies);
      }

      return startForeground(place, command.shouldOpen, dependencies);
    case "status":
      return printStatus(place.port, dependencies);
    case "stop":
      return stopRunning(place.port, dependencies);
    case "autostart":
    case "shortcut":
      return switchSystemEntry(command.kind, command.enabled, dependencies);
    case "update":
      return updateNow(place.port, dependencies);
    case "update auto":
      return switchAutomaticUpdates(command.enabled, dependencies);
  }
}

async function startForeground(
  place: CliPlace,
  shouldOpen: boolean,
  dependencies: CliServiceDependencies,
): Promise<CliReply | undefined> {
  const refused = await checkBeforeForeground(place.port, dependencies);

  if (refused !== undefined) {
    return refused;
  }

  await runInProcess(place, { mode: "foreground", shouldOpen, shouldAdoptSessions: false });

  return undefined;
}

// why: "autostart on" writes the port of the proxy this folder runs, not the default, so the next logon starts it where harnesses already point
async function createCliDependencies(place: CliPlace): Promise<CliServiceDependencies> {
  const record = await readPidRecord(place.directory);
  const log = createLog(place.directory);
  const dependencies: CliServiceDependencies = {
    settingsDirectory: place.directory,
    version: place.version,
    probe: async (port) => probePort({ port, token: await readVaultToken(place.directory) }),
    launch: (port) => launchHiddenService(place.directory, port),
    endProcess: (pid) => process.kill(pid),
    openPage: (address) => openPageFromCli(address, place.directory),
    autostart: createSystemAutostart(record?.port ?? place.port),
    shortcut: createSystemLauncher(record?.port ?? place.port),
    log,
    askUpdate: (address) =>
      askProxyToUpdate(address, { readToken: () => readVaultToken(place.directory) }),
    updateChoices: createUpdateChoicesStore(place.directory, process.env),
  };

  return dependencies;
}

// why: a foreground run keeps today's behavior and a service run is the hidden child; both record their pid, so stop and a version restart find them
async function runInProcess(place: CliPlace, start: InProcessStart): Promise<void> {
  const { mode, shouldOpen } = start;
  const pageAccess = createPageAccess();

  if (start.shouldAdoptSessions) {
    pageAccess.adoptSessions(await receivePageSessions());
  }

  const isService = mode === "service";
  const log = createLog(place.directory);
  const running = await runService({
    settingsDirectory: place.directory,
    version: place.version,
    port: place.port,
    mode,
    pid: process.pid,
    autostart: createSystemAutostart(place.port),
    shortcut: createSystemLauncher(place.port),
    log,
    openPage: (target) => void openPageInBrowser(target, place.directory),
    onStopped: () => process.exit(EXIT_OK),
    startTray:
      isService && process.platform === "win32"
        ? (trayOptions) =>
            startTray({ ...trayOptions, iconFile: path.join(ICON_FOLDER, TRAY_ICON) })
        : undefined,
    pageAccess,
    relaunch: isService
      ? (port, sessions) => launchHiddenService(place.directory, port, composeHandoff(sessions))
      : undefined,
    update: {
      environment: process.env,
      findInstall,
      findLatest: () => findLatestVersion(runCommand),
      verifyProvenance: (version) =>
        verifyProvenance(version, createProvenanceDependencies(runCommand)),
      launchUpdater: isService
        ? (launch) => launchUpdateProcess(place.directory, launch)
        : undefined,
    },
  });

  if (!running.isOk) {
    tellParent({ kind: "failed", reason: running.reason, fix: running.fix });
    writeReply({ exitCode: EXIT_FAILURE, text: `${running.reason}. Fix: ${running.fix}` });
    return;
  }

  process.once("SIGINT", () => void running.stop());
  process.once("SIGTERM", () => void running.stop());
  tellParent({ kind: "ready", address: running.address });

  if (isService) {
    return;
  }

  const banner = [
    `flex-patchbay ${place.version} is running at ${running.address}`,
    `Settings folder: ${place.directory}`,
    `Log: ${logFilePath(place.directory)}`,
    "Press Ctrl+C to stop.",
  ].join("\n");

  process.stdout.write(`${banner}\n`);

  if (shouldOpen) {
    await openPageInBrowser(
      composePageEntry(running.address, running.mintPageCode()),
      place.directory,
    );
  }
}

// why: the update process is the lean entry beside this file, never this CLI, which loads the keyring (plan decision 1); it runs from the settings folder so no handle stays on the package folder npm replaces
function launchUpdateProcess(directory: string, launch: UpdaterLaunch): Promise<LaunchResult> {
  const launched = launchService({
    nodePath: process.execPath,
    cliFile: CLI_FILE,
    port: launch.port,
    settingsDirectory: directory,
    handoff: composeHandoff(launch.sessions),
    entry: {
      file: UPDATE_FILE,
      args: [
        APPLY_FLAG,
        launch.version,
        "--port",
        String(launch.port),
        AFTER_PID_FLAG,
        String(launch.afterPid),
      ],
      workingFolder: directory,
    },
  });

  return launched;
}

function launchHiddenService(
  directory: string,
  port: number,
  handoff?: HandoffMessage,
): Promise<LaunchResult> {
  const launched = launchService({
    nodePath: process.execPath,
    cliFile: CLI_FILE,
    port,
    settingsDirectory: directory,
    handoff,
  });

  return launched;
}

function createLog(directory: string): ServiceLog {
  const vault = createSecretVault({ directory, keychain: createSystemKeychain() });
  const settings = createSettingsService(directory, process.env, vault);
  const log = createServiceLog({
    directory,
    readSecrets: async () => {
      const [loaded, stored] = await Promise.all([settings.load(), vault.read()]);
      const keys = loaded.isOk ? Object.values(loaded.value.keys.values) : [];
      const token = stored.isOk ? stored.value.accessToken : undefined;
      const secrets = token === undefined ? keys : [...keys, token];

      return secrets;
    },
  });

  return log;
}

function createSystemAutostart(port: number): Autostart {
  const autostart = createAutostart({
    platform: process.platform,
    homeDirectory: os.homedir(),
    environment: process.env,
    launch: { nodePath: process.execPath, cliFile: CLI_FILE, port },
    detect: findInstall,
  });

  return autostart;
}

function createSystemLauncher(port: number): Launcher {
  const launcher = createLauncher({
    platform: process.platform,
    homeDirectory: os.homedir(),
    environment: process.env,
    launch: { nodePath: process.execPath, cliFile: CLI_FILE, port, iconFolder: ICON_FOLDER },
    detect: findInstall,
  });

  return launcher;
}

// why: a new vault each time, since a vault reads the keychain once when it is built and a service started a moment ago may write the key after that
async function readVaultToken(directory: string): Promise<string | undefined> {
  const vault = createSecretVault({ directory, keychain: createSystemKeychain() });
  const stored = await readAccessToken(vault);
  const token = stored.isOk ? stored.value : undefined;

  return token;
}

// why: a proxy before this version has no page codes and still opens without one, so the bare address is the fallback
async function openPageFromCli(address: string, directory: string): Promise<void> {
  const entry = await requestPageEntry(address, { readToken: () => readVaultToken(directory) });

  await openPageInBrowser(entry ?? address, directory);
}

// why: the redirect files that keep the one-time link off command lines live in this user's settings folder
async function openPageInBrowser(target: string, directory: string): Promise<void> {
  await openPageReporting(target, {
    platform: process.platform,
    launchFolder: path.join(directory, LAUNCH_FOLDER),
    onFailure: (failed) => {
      const isOneTime = new URL(failed).searchParams.has(CODE_PARAMETER);
      const limit = isOneTime ? " The link works once, within 2 minutes." : "";

      process.stdout.write(`Open ${failed} in your browser.${limit}\n`);
    },
  });
}

function writeReply(reply: CliReply): void {
  const output = reply.exitCode === EXIT_OK ? process.stdout : process.stderr;

  output.write(`${reply.text}\n`);
  process.exitCode = reply.exitCode;
}

if (import.meta.main) {
  await startCli(process.argv.slice(2));
}
