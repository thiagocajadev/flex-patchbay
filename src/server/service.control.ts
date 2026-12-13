import type { Autostart, AutostartState } from "./autostart.contract.ts";
import type { Launcher } from "./launcher.contract.ts";
import type { LaunchResult } from "./service.launch.ts";
import type { ServiceLog } from "./service.log.ts";
import { readPidRecord, removePidRecord } from "./service.pid.ts";
import type { PortAnswer, RunningFacts } from "./service.probe.ts";
import type { UpdateChoicesStore } from "./update.choices.ts";
import type { UpdateRequestAnswer } from "./update.client.ts";

type CliReply = { exitCode: number; text: string };

type CliServiceDependencies = {
  settingsDirectory: string;
  version: string;
  probe: (port: number) => Promise<PortAnswer>;
  launch: (port: number) => Promise<LaunchResult>;
  endProcess: (pid: number) => void;
  openPage: (address: string) => Promise<void>;
  autostart: Autostart;
  shortcut: Launcher;
  log: ServiceLog;
  pause?: (milliseconds: number) => Promise<void>;
  askUpdate?: (address: string) => Promise<UpdateRequestAnswer>;
  updateChoices?: UpdateChoicesStore;
};

type RunningProxy = { port: number; answer: PortAnswer };

const EXIT_OK = 0;
const EXIT_FAILURE = 1;
const STOP_WAIT_MS = 5000;
const STOP_POLL_MS = 100;
const LOOPBACK_HOST = "127.0.0.1";

const pauseFor = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

// why: the record names the proxy this settings folder started, so a live record wins over --port; a record is dropped only when its port shows its process is gone, never on a slow answer
async function findRunning(
  port: number,
  dependencies: CliServiceDependencies,
): Promise<RunningProxy> {
  const record = await readPidRecord(dependencies.settingsDirectory);

  if (record !== undefined) {
    const answer = await dependencies.probe(record.port);
    // why: a proxy that refuses this user's token cannot be told apart from this folder's own when the keychain is locked, so its record is kept rather than lost
    const isRecordAlive =
      answer.kind === "silent" ||
      answer.kind === "foreign" ||
      (answer.kind === "patchbay" && answer.facts.pid === record.pid);

    if (isRecordAlive) {
      const recorded: RunningProxy = { port: record.port, answer };

      return recorded;
    }

    await removePidRecord(dependencies.settingsDirectory, record.pid);
  }

  const answer = await dependencies.probe(port);
  const probed: RunningProxy = { port, answer };

  return probed;
}

// why: a process is ended only after the probe saw it answer with this pid (PLAN D2); on Windows that ends it at once, so the record and a log line are written here
async function stopProcess(
  pid: number,
  port: number,
  dependencies: CliServiceDependencies,
): Promise<boolean> {
  const pause = dependencies.pause ?? pauseFor;

  try {
    dependencies.endProcess(pid);
  } catch {
    // why: a process that already ended is the outcome stop wants
  }

  for (let waited = 0; waited < STOP_WAIT_MS; waited += STOP_POLL_MS) {
    const answer = await dependencies.probe(port);
    const isGone =
      answer.kind === "nothing" ||
      answer.kind === "other" ||
      answer.kind === "foreign" ||
      (answer.kind === "patchbay" && answer.facts.pid !== pid);

    if (isGone) {
      await removePidRecord(dependencies.settingsDirectory, pid);
      await dependencies.log.write("service.stop", `the CLI ended pid ${pid}`);
      const stopped = true;

      return stopped;
    }

    await pause(STOP_POLL_MS);
  }

  return false;
}

function describeAutostart(state: AutostartState): string {
  const described =
    state.state === "unavailable"
      ? `unavailable: ${state.reason}. Install it with "${state.installCommand}"`
      : state.state;

  return described;
}

function refusePortTaken(port: number): CliReply {
  const refused: CliReply = {
    exitCode: EXIT_FAILURE,
    text: `port ${port} on ${LOOPBACK_HOST} is already in use by another program. Fix: stop the program that uses it, or start with --port <number>`,
  };

  return refused;
}

// why: the proxy on the port refused this user's token, so it belongs to another OS user or another settings folder, and its keys are not this user's to reach
function refuseForeign(port: number): CliReply {
  const refused: CliReply = {
    exitCode: EXIT_FAILURE,
    text: `port ${port} on ${LOOPBACK_HOST} is taken by a flex-patchbay that does not accept this user's access token: another user's, or one that uses another settings folder. Fix: start with --port <number>; if it is yours, unlock the system keychain and try again`,
  };

  return refused;
}

function refuseSilent(port: number): CliReply {
  const refused: CliReply = {
    exitCode: EXIT_FAILURE,
    text: `a program on port ${port} took the connection but did not answer in time. Fix: run the command again; if it repeats, read proxy.log in the settings folder`,
  };

  return refused;
}

// why: a proxy that does not report its pid was started by hand before 0.9.0; ending a process found only by its port could hit the wrong one (PLAN D1)
function refuseUnmanaged(facts: RunningFacts): CliReply {
  const refused: CliReply = {
    exitCode: EXIT_FAILURE,
    text: `flex-patchbay ${facts.version} is running at ${facts.address}, started by hand. Fix: stop it with Ctrl+C in its window, then run this command again`,
  };

  return refused;
}

function refuseStillRunning(facts: RunningFacts): CliReply {
  const refused: CliReply = {
    exitCode: EXIT_FAILURE,
    text: `flex-patchbay ${facts.version} (pid ${facts.pid}) did not stop within ${STOP_WAIT_MS / 1000} s. Fix: end that process in the Task Manager, then run this command again`,
  };

  return refused;
}

export type { CliReply, CliServiceDependencies, RunningProxy };
export {
  describeAutostart,
  EXIT_FAILURE,
  EXIT_OK,
  findRunning,
  refuseForeign,
  refusePortTaken,
  refuseSilent,
  refuseStillRunning,
  refuseUnmanaged,
  stopProcess,
};
