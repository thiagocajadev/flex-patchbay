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

type SystemEntry = "autostart" | "shortcut";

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
    const idle: CliReply = { exitCode: EXIT_OK, text: `flex-patchbay is not running${otherNote}.` };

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

export type { CliReply, CliServiceDependencies, SystemEntry };
export { checkBeforeForeground, printStatus, startInBackground, stopRunning, switchSystemEntry };
