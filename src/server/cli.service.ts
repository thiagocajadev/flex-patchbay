import {
  type CliReply,
  type CliServiceDependencies,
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
} from "./service.control.ts";
import type { ServiceLogEvent } from "./service.log.ts";
import { logFilePath } from "./service.log.ts";
import type { RunningFacts } from "./service.probe.ts";
import { createShortcutOfferStore } from "./shortcut.offer.ts";
import type { UpdateRequestAnswer } from "./update.client.ts";
import { createUpdateRecord } from "./update.record.ts";

type SystemEntry = "autostart" | "shortcut";

const STATUS_UNAVAILABLE = 503;

const SYSTEM_ENTRIES: Readonly<Record<SystemEntry, { label: string; event: ServiceLogEvent }>> = {
  autostart: { label: "Start with the system", event: "autostart.change" },
  shortcut: { label: "App shortcut", event: "shortcut.change" },
};

// why: the default run leaves no terminal open: it reuses a proxy that answers, restarts one of another version, and starts a hidden one otherwise (SPEC)
async function startInBackground(
  port: number,
  shouldOpen: boolean,
  dependencies: CliServiceDependencies,
): Promise<CliReply> {
  const running = await findRunning(port, dependencies);
  const { answer } = running;

  if (answer.kind === "other") {
    return refusePortTaken(running.port);
  }

  if (answer.kind === "foreign") {
    return refuseForeign(running.port);
  }

  if (answer.kind === "silent") {
    return refuseSilent(running.port);
  }

  if (answer.kind === "patchbay" && answer.facts.version === dependencies.version) {
    const reused = await reuseRunning(answer.facts, shouldOpen, dependencies);

    return reused;
  }

  if (answer.kind === "patchbay") {
    const restarted = await restartOtherVersion(answer.facts, running.port, dependencies);

    if (restarted !== undefined) {
      return restarted;
    }
  }

  const launched = await launchAndOpen(running.port, shouldOpen, dependencies);

  return launched;
}

async function reuseRunning(
  facts: RunningFacts,
  shouldOpen: boolean,
  dependencies: CliServiceDependencies,
): Promise<CliReply> {
  if (shouldOpen) {
    await dependencies.openPage(facts.address);
  }

  const reply: CliReply = {
    exitCode: EXIT_OK,
    text: `flex-patchbay ${facts.version} is already running at ${facts.address}`,
  };

  return reply;
}

async function restartOtherVersion(
  facts: RunningFacts,
  port: number,
  dependencies: CliServiceDependencies,
): Promise<CliReply | undefined> {
  if (facts.pid === undefined) {
    return refuseUnmanaged(facts);
  }

  await dependencies.log.write(
    "service.restart",
    `replacing flex-patchbay ${facts.version} (pid ${facts.pid}) with ${dependencies.version}`,
  );
  const stopped = await stopProcess(facts.pid, port, dependencies);
  const reply = stopped ? undefined : refuseStillRunning(facts);

  return reply;
}

// why: two runs at the same moment both find the port free; the one that loses the bind reuses the proxy the other started
async function launchAndOpen(
  port: number,
  shouldOpen: boolean,
  dependencies: CliServiceDependencies,
): Promise<CliReply> {
  const launched = await dependencies.launch(port);

  if (!launched.isOk) {
    const winner = await dependencies.probe(port);

    if (winner.kind === "patchbay" && winner.facts.version === dependencies.version) {
      const reused = await reuseRunning(winner.facts, shouldOpen, dependencies);

      return reused;
    }

    const failed: CliReply = {
      exitCode: EXIT_FAILURE,
      text: `${launched.reason}. Fix: ${launched.fix}`,
    };

    return failed;
  }

  if (shouldOpen) {
    await dependencies.openPage(launched.address);
  }

  const banner = [
    `flex-patchbay ${dependencies.version} is running in the background at ${launched.address}`,
    `Settings folder: ${dependencies.settingsDirectory}`,
    `Log: ${logFilePath(dependencies.settingsDirectory)}`,
    'Stop it with "flex-patchbay stop".',
  ].join("\n");
  const reply: CliReply = { exitCode: EXIT_OK, text: banner };

  return reply;
}

// why: a foreground run would overwrite the record of a proxy this settings folder already runs, so it starts only when none answers
async function checkBeforeForeground(
  port: number,
  dependencies: CliServiceDependencies,
): Promise<CliReply | undefined> {
  const { answer, port: answeringPort } = await findRunning(port, dependencies);

  if (answer.kind === "silent") {
    return refuseSilent(answeringPort);
  }

  if (answer.kind === "foreign") {
    return refuseForeign(answeringPort);
  }

  if (answer.kind !== "patchbay") {
    return undefined;
  }

  const refused: CliReply = {
    exitCode: EXIT_FAILURE,
    text: `flex-patchbay ${answer.facts.version} is already running at ${answer.facts.address}. Fix: run "flex-patchbay stop" first, then start with --foreground`,
  };

  return refused;
}

async function printStatus(port: number, dependencies: CliServiceDependencies): Promise<CliReply> {
  const running = await findRunning(port, dependencies);
  const { answer } = running;

  if (answer.kind === "silent") {
    return refuseSilent(running.port);
  }

  if (answer.kind !== "patchbay") {
    const otherNote =
      answer.kind === "other"
        ? ` (another program answers on port ${running.port})`
        : answer.kind === "foreign"
          ? ` (another user's flex-patchbay, or one with another settings folder, answers on port ${running.port})`
          : "";
    const stoppedLines = await describeStoppedUpdate(dependencies.settingsDirectory);
    const text = [`flex-patchbay is not running${otherNote}.`, ...stoppedLines].join("\n");
    const idle: CliReply = { exitCode: EXIT_OK, text };

    return idle;
  }

  const [autostart, shortcut] = await Promise.all([
    dependencies.autostart.read(),
    dependencies.shortcut.read(),
  ]);
  const lines = [
    `flex-patchbay ${answer.facts.version} is running at ${answer.facts.address}`,
    `Process: ${answer.facts.pid ?? "unknown (started by a version before 0.9.0)"}`,
    `Mode: ${answer.facts.mode ?? "foreground"}`,
    `Running since: ${answer.facts.startedAt ?? "unknown"}`,
    `Start with the system: ${describeAutostart(autostart)}`,
    `App shortcut: ${describeAutostart(shortcut)}`,
    `Log: ${logFilePath(dependencies.settingsDirectory)}`,
  ];
  const reply: CliReply = { exitCode: EXIT_OK, text: lines.join("\n") };

  return reply;
}

// why: a proxy that an update left stopped answers nothing, so status reads what the update process wrote (SPEC wave D)
async function describeStoppedUpdate(settingsDirectory: string): Promise<string[]> {
  const stopped = await createUpdateRecord(settingsDirectory).readStopped();

  if (stopped === undefined) {
    return [];
  }

  const lines = [
    `The update to ${stopped.version} left it stopped (${stopped.at}): ${stopped.reason}`,
    `Fix: ${stopped.fix}`,
  ];

  return lines;
}

async function stopRunning(port: number, dependencies: CliServiceDependencies): Promise<CliReply> {
  const running = await findRunning(port, dependencies);
  const { answer } = running;

  if (answer.kind === "silent") {
    return refuseSilent(running.port);
  }

  if (answer.kind !== "patchbay") {
    const idle: CliReply = { exitCode: EXIT_OK, text: "flex-patchbay is not running." };

    return idle;
  }

  if (answer.facts.pid === undefined) {
    return refuseUnmanaged(answer.facts);
  }

  const isStopped = await stopProcess(answer.facts.pid, running.port, dependencies);
  const reply: CliReply = isStopped
    ? { exitCode: EXIT_OK, text: `flex-patchbay ${answer.facts.version} stopped.` }
    : refuseStillRunning(answer.facts);

  return reply;
}

// why: Start with the system and the app shortcut are both per-user entries switched on and off the same way
async function switchSystemEntry(
  entry: SystemEntry,
  enabled: boolean,
  dependencies: CliServiceDependencies,
): Promise<CliReply> {
  const target = dependencies[entry];
  const { label, event } = SYSTEM_ENTRIES[entry];
  const changed = enabled ? await target.enable() : await target.disable();

  if (!changed.isOk) {
    const failed: CliReply = {
      exitCode: EXIT_FAILURE,
      text: `${changed.reason}. Fix: ${changed.fix}`,
    };

    return failed;
  }

  // why: a shortcut switched from the CLI answers the page's first-run offer too, so the banner does not ask again
  if (entry === "shortcut") {
    await createShortcutOfferStore(dependencies.settingsDirectory).answer();
  }

  await dependencies.log.write(
    event,
    `${label.toLowerCase()} is now ${changed.value.state} (from the CLI)`,
  );
  const note = changed.desktopFailure === undefined ? "" : `\nNote: ${changed.desktopFailure}.`;
  const reply: CliReply = {
    exitCode: EXIT_OK,
    text: `${label}: ${describeAutostart(changed.value)}${note}`,
  };

  return reply;
}

const UPDATE_FIXES: Readonly<Record<string, string>> = {
  linked: "this is an npm link to a checkout; update it with git pull and npm run build",
  "not-global": 'install it with "npm i -g flex-patchbay@latest"',
  foreground: 'press Ctrl+C in the terminal that runs it, then run "flex-patchbay update"',
  registry: 'check the network or your npm registry, then run "flex-patchbay update" again',
};

const PROVENANCE_WARNINGS: Readonly<Record<string, string>> = {
  missing: "it was published without provenance",
  mismatch: "its provenance names another repository or workflow",
  unchecked: "the check could not run; see the log",
};

// why: this process holds the keyring's .node loaded, so it asks the proxy to update and returns instead of waiting while npm replaces the package (plan decision 6)
async function updateNow(port: number, dependencies: CliServiceDependencies): Promise<CliReply> {
  const started = await startInBackground(port, false, dependencies);

  if (started.exitCode !== EXIT_OK) {
    return started;
  }

  const running = await findRunning(port, dependencies);
  const { answer } = running;

  if (answer.kind !== "patchbay" || dependencies.askUpdate === undefined) {
    const silent: CliReply = {
      exitCode: EXIT_FAILURE,
      text: `flex-patchbay did not answer on port ${running.port}. Fix: run "flex-patchbay status"`,
    };

    return silent;
  }

  const asked = await dependencies.askUpdate(answer.facts.address);
  const reply = describeUpdateAnswer(asked, answer.facts.version, dependencies);

  return reply;
}

// why: a manual update installs a version this repository's release workflow did not build only because the person asked (SPEC Q4), so the CLI says so
function describeProvenanceWarning(version: string, provenance: string | undefined): string[] {
  if (provenance === "verified") {
    return [];
  }

  const detail =
    provenance === undefined
      ? "its provenance is still being checked"
      : (PROVENANCE_WARNINGS[provenance] ?? `its provenance is ${provenance}`);
  const lines = [
    `Warning: ${version} is not verified as built by this repository's release workflow: ${detail}.`,
    "Automatic updates never install such a version; this one installs because you asked.",
  ];

  return lines;
}

function describeUpdateAnswer(
  asked: UpdateRequestAnswer,
  current: string,
  dependencies: CliServiceDependencies,
): CliReply {
  const log = logFilePath(dependencies.settingsDirectory);

  if (asked.kind === "accepted") {
    const lines = [
      `Updating flex-patchbay ${current} to ${asked.version}.`,
      "The proxy waits for requests in flight, stops for the install and starts again on its own; open pages stay signed in.",
      "If the new version does not start, it goes back to this one.",
      `Run "flex-patchbay status" in a minute to see the version. Log: ${log}`,
      ...describeProvenanceWarning(asked.version, asked.provenance),
    ];
    const accepted: CliReply = { exitCode: EXIT_OK, text: lines.join("\n") };

    return accepted;
  }

  if (asked.kind === "unreachable") {
    const unreachable: CliReply = {
      exitCode: EXIT_FAILURE,
      text: `The update was not asked: ${asked.reason}. Fix: see ${log}`,
    };

    return unreachable;
  }

  const fix = asked.reason === undefined ? undefined : UPDATE_FIXES[asked.reason];
  const isRefusal = asked.status === STATUS_UNAVAILABLE;
  const text =
    fix === undefined ? `${asked.title}: ${asked.detail}.` : `${asked.title}. Fix: ${fix}`;
  const refused: CliReply = { exitCode: isRefusal ? EXIT_FAILURE : EXIT_OK, text };

  return refused;
}

// why: a choice of the person, so it is saved even while no proxy runs; a running proxy reads it at its next check
async function switchAutomaticUpdates(
  enabled: boolean,
  dependencies: CliServiceDependencies,
): Promise<CliReply> {
  const store = dependencies.updateChoices;
  const saved = store === undefined ? undefined : await store.save({ automatic: enabled });

  if (store === undefined || saved === undefined || !saved.isOk) {
    const reason = saved !== undefined && !saved.isOk ? saved.error.reason : "no settings folder";
    const failed: CliReply = {
      exitCode: EXIT_FAILURE,
      text: `Automatic updates were not changed: ${reason}`,
    };

    return failed;
  }

  const choices = await store.read();
  const state = enabled ? "on" : "off";

  await dependencies.log.write(
    "update.change",
    `automatic updates are now ${state} (from the CLI)`,
  );
  const reply: CliReply = {
    exitCode: EXIT_OK,
    text: describeAutomaticChoice(enabled, choices.isCheckOn),
  };

  return reply;
}

function describeAutomaticChoice(enabled: boolean, isCheckOn: boolean): string {
  const checkNote = isCheckOn
    ? ""
    : "\nNote: the update check is off (FLEX_PATCHBAY_UPDATE_CHECK=off or the Status switch), so no new version is found.";
  const text = enabled
    ? `Automatic updates: on. A new version installs on its own 72 h after it is published, never across a major version, and only when no request is in flight.${checkNote}`
    : 'Automatic updates: off. flex-patchbay tells you about new versions; install one with "flex-patchbay update".';

  return text;
}

export type { CliReply, CliServiceDependencies, SystemEntry };
export {
  checkBeforeForeground,
  printStatus,
  startInBackground,
  stopRunning,
  switchAutomaticUpdates,
  switchSystemEntry,
  updateNow,
};
