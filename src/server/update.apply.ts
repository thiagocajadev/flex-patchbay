import path from "node:path";
import type { PageSessionRecord } from "./access.page.ts";
import { type CommandRunner, runCommand } from "./autostart.contract.ts";
import { PACKAGE_ROOT } from "./install.detect.ts";
import { receivePageSessions, tellParent } from "./service.channel.ts";
import { composeHandoff } from "./service.handoff.ts";
import { type LaunchResult, launchService } from "./service.launch.ts";
import { createServiceLog, type ServiceLog } from "./service.log.ts";
import { readPidRecord } from "./service.pid.ts";
import { currentSettingsHost, resolveSettingsDir } from "./settings.resolve.ts";
import { type InstallResult, installExactVersion, readInstalledVersion } from "./update.install.ts";
import { notifyStop, type StopNotice } from "./update.notify.ts";
import { parseStableVersion } from "./update.policy.ts";
import { createUpdateRecord, type UpdateRecord } from "./update.record.ts";

// why: this entry must never reach @napi-rs/keyring: a process that loads it from the folder npm replaces keeps the .node locked on Windows (plan decision 1, A1); update.apply.test.ts walks these imports

type ApplyRequest = { version: string; port: number; afterPid: number };

type ApplyDependencies = {
  settingsDirectory: string;
  packageRoot: string;
  runner: CommandRunner;
  log: ServiceLog;
  record: UpdateRecord;
  launch: (port: number, sessions: PageSessionRecord[]) => Promise<LaunchResult>;
  waitForExit: (pid: number) => Promise<boolean>;
  endProcess: (pid: number) => void;
  // why: answers the reason the notification was not shown, or nothing
  notify: (notice: StopNotice) => Promise<string | undefined>;
  now: () => Date;
};

type ApplyPlace = {
  request: ApplyRequest;
  previous: string;
  sessions: PageSessionRecord[];
  dependencies: ApplyDependencies;
};

type ApplyOutcome =
  | { kind: "updated"; pid: number }
  | { kind: "rolled-back"; pid: number; reason: string }
  | { kind: "stopped"; reason: string; fix: string };

const APPLY_FLAG = "--apply-update";
const PORT_FLAG = "--port";
const AFTER_PID_FLAG = "--after-pid";
const WHOLE_NUMBER = /^\d+$/;
const HIGHEST_PORT = 65_535;
const CLI_FILE_PARTS = ["dist", "server", "cli.start.js"] as const;
// why: the new proxy has 30 s to answer before the update rolls back (SPEC)
const NEW_PROXY_TIMEOUT_MS = 30_000;
const EXIT_WAIT_MS = 30_000;
const EXIT_POLL_MS = 200;
const EXIT_FAILURE = 1;

async function startUpdateProcess(argv: readonly string[]): Promise<void> {
  const request = parseApplyArguments(argv);
  const directory = resolveSettingsDir(currentSettingsHost());

  if (request === undefined || !directory.isOk) {
    tellParent({
      kind: "failed",
      reason: "the update process was started with arguments it does not understand",
      fix: "run flex-patchbay update again",
    });
    process.exitCode = EXIT_FAILURE;
    return;
  }

  const dependencies = createApplyDependencies(directory.value);
  const outcome = await takeOverAndApply(request, dependencies);

  process.exitCode = outcome.kind === "stopped" ? EXIT_FAILURE : 0;
}

// why: the old proxy waits for "ready" before it exits, so the update process sends it only once it holds the page sessions and knows which version to go back to
async function takeOverAndApply(
  request: ApplyRequest,
  dependencies: ApplyDependencies,
): Promise<ApplyOutcome> {
  const previous = await readInstalledVersion(dependencies.packageRoot);

  if (previous === undefined || parseStableVersion(previous) === undefined) {
    const reason = `the installed version in ${dependencies.packageRoot} could not be read`;

    tellParent({ kind: "failed", reason, fix: "reinstall with npm i -g flex-patchbay" });
    const refused: ApplyOutcome = { kind: "stopped", reason, fix: "npm i -g flex-patchbay" };

    return refused;
  }

  const sessions = await receivePageSessions();

  tellParent({ kind: "ready", address: `http://127.0.0.1:${request.port}` });
  const outcome = await applyUpdate({ request, previous, sessions, dependencies });

  return outcome;
}

async function applyUpdate(place: ApplyPlace): Promise<ApplyOutcome> {
  const { request, previous, dependencies } = place;
  const { log } = dependencies;

  await log.write(
    "update.apply",
    `updating flex-patchbay ${previous} to ${request.version}; waiting for pid ${request.afterPid} to stop`,
  );
  const hasExited = await dependencies.waitForExit(request.afterPid);

  if (!hasExited) {
    await log.write("update.apply", `pid ${request.afterPid} still runs; installing anyway`);
  }

  const installed = await installExactVersion(dependencies.runner, request.version);

  if (!installed.isOk) {
    const rolledBack = await rollBack(place, installed.reason);

    return rolledBack;
  }

  const outcome = await startInstalled(place);

  return outcome;
}

async function startInstalled(place: ApplyPlace): Promise<ApplyOutcome> {
  const { request, dependencies } = place;
  const started = await startProxy(place, request.version);

  if (!started.isOk) {
    const rolledBack = await rollBack(place, started.reason);

    return rolledBack;
  }

  await dependencies.record.clearFailure();
  await dependencies.log.write(
    "update.apply",
    `flex-patchbay ${request.version} runs (pid ${started.pid})`,
  );
  const updated: ApplyOutcome = { kind: "updated", pid: started.pid };

  return updated;
}

type StartedProxy = { isOk: true; pid: number } | { isOk: false; reason: string };

// why: "ready" alone could come from a proxy npm did not replace, so the version its pid record names must be the one installed
async function startProxy(place: ApplyPlace, version: string): Promise<StartedProxy> {
  const { request, sessions, dependencies } = place;
  const launched = await dependencies.launch(request.port, sessions);

  if (!launched.isOk) {
    const failed: StartedProxy = {
      isOk: false,
      reason: `${version} did not start: ${launched.reason}`,
    };

    return failed;
  }

  const record = await readPidRecord(dependencies.settingsDirectory);

  if (record?.pid !== launched.pid || record.version !== version) {
    dependencies.endProcess(launched.pid);
    const reason = `the proxy that started reports version ${record?.version ?? "unknown"}, not ${version}`;
    const mismatched: StartedProxy = { isOk: false, reason };

    return mismatched;
  }

  const started: StartedProxy = { isOk: true, pid: launched.pid };

  return started;
}

// why: a failed update must leave the person where they were: the previous exact version installed and running, with the failure remembered so automatic mode does not try it again (SPEC, plan decision 4)
async function rollBack(place: ApplyPlace, reason: string): Promise<ApplyOutcome> {
  const { request, previous, dependencies } = place;
  const { log } = dependencies;

  await dependencies.record.rememberFailure({
    version: request.version,
    at: dependencies.now().toISOString(),
    reason,
  });
  await log.write("update.rollback", `${reason}; going back to ${previous}`);
  const restored = await restorePrevious(place);

  if (!restored.isOk) {
    return stopWithFix(place, restored.reason);
  }

  const started = await startProxy(place, previous);

  if (!started.isOk) {
    return stopWithFix(place, started.reason);
  }

  await log.write("update.rollback", `flex-patchbay ${previous} runs again (pid ${started.pid})`);
  const rolledBack: ApplyOutcome = { kind: "rolled-back", pid: started.pid, reason };

  return rolledBack;
}

async function restorePrevious(place: ApplyPlace): Promise<InstallResult> {
  const { previous, dependencies } = place;
  const installed = await readInstalledVersion(dependencies.packageRoot);

  if (installed === previous) {
    const unchanged: InstallResult = { isOk: true };

    return unchanged;
  }

  const restored = await installExactVersion(dependencies.runner, previous);

  return restored;
}

// why: no proxy runs after this, so the stop is written where the next proxy and "flex-patchbay status" read it (SPEC wave D)
async function stopWithFix(place: ApplyPlace, reason: string): Promise<ApplyOutcome> {
  const { request, previous, dependencies } = place;
  const fix = `run "npm i -g flex-patchbay@${previous}", then "flex-patchbay"`;

  await dependencies.log.write("update.failed", `${reason}. The proxy is stopped. Fix: ${fix}`);
  const remembered = await dependencies.record.rememberStopped({
    at: dependencies.now().toISOString(),
    version: request.version,
    reason,
    fix,
  });

  if (!remembered.isOk) {
    await dependencies.log.write(
      "update.failed",
      `the stop was not written to update-state.json, so Status will not show it: ${remembered.error.reason}`,
    );
  }

  const notifyFailure = await dependencies.notify({ version: request.version, fix });

  if (notifyFailure !== undefined) {
    await dependencies.log.write(
      "update.failed",
      `the system notification of the stop was not shown: ${notifyFailure}`,
    );
  }

  const stopped: ApplyOutcome = { kind: "stopped", reason, fix };

  return stopped;
}

function parseApplyArguments(argv: readonly string[]): ApplyRequest | undefined {
  const version = readFlag(argv, APPLY_FLAG);
  const portText = readFlag(argv, PORT_FLAG) ?? "";
  const afterPidText = readFlag(argv, AFTER_PID_FLAG) ?? "";
  const port = Number(portText);
  const afterPid = Number(afterPidText);
  const isValid =
    version !== undefined &&
    parseStableVersion(version) !== undefined &&
    WHOLE_NUMBER.test(portText) &&
    port > 0 &&
    port <= HIGHEST_PORT &&
    WHOLE_NUMBER.test(afterPidText);
  const request: ApplyRequest | undefined = isValid ? { version, port, afterPid } : undefined;

  return request;
}

function readFlag(argv: readonly string[], flag: string): string | undefined {
  const position = argv.indexOf(flag);
  const value = position === -1 ? undefined : argv[position + 1];

  return value;
}

function createApplyDependencies(settingsDirectory: string): ApplyDependencies {
  const cliFile = path.join(PACKAGE_ROOT, ...CLI_FILE_PARTS);
  const dependencies: ApplyDependencies = {
    settingsDirectory,
    packageRoot: PACKAGE_ROOT,
    runner: runCommand,
    // why: the log redacts against the vault's keys, which need the keyring; these lines carry versions, pids and npm's first error line, never a key
    log: createServiceLog({ directory: settingsDirectory, readSecrets: async () => [] }),
    record: createUpdateRecord(settingsDirectory),
    launch: (port, sessions) =>
      launchService({
        nodePath: process.execPath,
        cliFile,
        port,
        settingsDirectory,
        handoff: composeHandoff(sessions),
        timeoutMs: NEW_PROXY_TIMEOUT_MS,
      }),
    waitForExit: (pid) => waitForProcessExit(pid, EXIT_WAIT_MS),
    endProcess: (pid) => {
      process.kill(pid);
    },
    notify: (notice) => notifyStop(notice, { platform: process.platform, runner: runCommand }),
    now: () => new Date(),
  };

  return dependencies;
}

// why: npm can replace the package only once the old proxy let go of the keyring's .node; signal 0 asks whether the pid still exists without touching it
async function waitForProcessExit(pid: number, limitMs: number): Promise<boolean> {
  const deadline = Date.now() + limitMs;

  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      return true;
    }

    await new Promise((resolve) => setTimeout(resolve, EXIT_POLL_MS));
  }

  const hasExited = !isProcessAlive(pid);

  return hasExited;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    const isOtherOwner = (error as NodeJS.ErrnoException).code === "EPERM";

    return isOtherOwner;
  }
}

if (import.meta.main) {
  await startUpdateProcess(process.argv.slice(2));
}

export type { ApplyDependencies, ApplyOutcome, ApplyRequest };
export { AFTER_PID_FLAG, APPLY_FLAG, applyUpdate, parseApplyArguments };
