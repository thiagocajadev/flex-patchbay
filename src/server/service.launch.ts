import { spawn } from "node:child_process";
import { readString } from "./json.read.ts";
import { type HandoffMessage, isHandoffRequest } from "./service.handoff.ts";
import { removePidRecord } from "./service.pid.ts";

type LaunchResult =
  | { isOk: true; address: string; pid: number }
  | { isOk: false; reason: string; fix: string };

type ServiceMessage =
  | { kind: "ready"; address: string }
  | { kind: "failed"; reason: string; fix: string };

type LaunchedChild = {
  pid?: number;
  connected: boolean;
  once: (event: "message" | "exit" | "error", listener: (...args: unknown[]) => void) => unknown;
  on: (event: "message", listener: (message: unknown) => void) => unknown;
  off: (event: "message", listener: (message: unknown) => void) => unknown;
  send: (message: HandoffMessage, callback: (error: Error | null) => void) => boolean;
  disconnect: () => void;
  unref: () => void;
  kill: () => boolean;
};

type ChildSpawner = (
  file: string,
  args: readonly string[],
  options?: { workingFolder?: string },
) => LaunchedChild;

// why: the update process is another entry with its own arguments, and it runs from a folder outside the package npm replaces
type LaunchEntry = { file: string; args: readonly string[]; workingFolder?: string };

type LaunchOptions = {
  nodePath: string;
  cliFile: string;
  port: number;
  settingsDirectory: string;
  spawnChild?: ChildSpawner;
  timeoutMs?: number;
  // why: given only by a restarting service; the successor asks for it before it listens, and nothing else answers that request
  handoff?: HandoffMessage;
  entry?: LaunchEntry;
};

const READY_TIMEOUT_MS = 15_000;
const ADOPT_SESSIONS_FLAG = "--adopt-sessions";

// why: detached with no stdio and windowsHide, the service outlives the terminal and shows no window; the IPC channel carries the page sessions of a restart, then "ready" or the failure, then it is let go
const spawnDetached: ChildSpawner = (file, args, options) => {
  const child = spawn(file, [...args], {
    cwd: options?.workingFolder,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });

  return child;
};

function launchService(options: LaunchOptions): Promise<LaunchResult> {
  const spawnChild = options.spawnChild ?? spawnDetached;
  const entry = options.entry ?? composeServiceEntry(options);
  const child = spawnChild(options.nodePath, [entry.file, ...entry.args], {
    workingFolder: entry.workingFolder,
  });
  const launched = new Promise<LaunchResult>((resolve) => {
    const timer = setTimeout(() => {
      void giveUp(child, options, resolve, {
        reason: `the proxy did not answer within ${(options.timeoutMs ?? READY_TIMEOUT_MS) / 1000} s`,
        fix: "see proxy.log in the settings folder, or run with --foreground to see the error",
      });
    }, options.timeoutMs ?? READY_TIMEOUT_MS);

    const listen = (message: unknown) => {
      if (options.handoff !== undefined && isHandoffRequest(message)) {
        // why: with a callback, a channel that closed in the meantime reports here instead of as an "error" event nobody listens to any more
        child.send(options.handoff, () => undefined);
        return;
      }

      child.off("message", listen);
      clearTimeout(timer);
      void settleMessage(child, options, resolve, readServiceMessage(message));
    };

    child.on("message", listen);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve({
        isOk: false,
        reason: `the proxy stopped before it started (exit code ${String(code)})`,
        fix: "see proxy.log in the settings folder, or run with --foreground to see the error",
      });
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      resolve({
        isOk: false,
        reason: `the proxy could not start (${String(error)})`,
        fix: "check that Node.js can start from this terminal",
      });
    });
  });

  return launched;
}

function composeServiceEntry(options: LaunchOptions): LaunchEntry {
  const handoffFlag = options.handoff === undefined ? [] : [ADOPT_SESSIONS_FLAG];
  const entry: LaunchEntry = {
    file: options.cliFile,
    args: ["--service", "--port", String(options.port), ...handoffFlag],
  };

  return entry;
}

async function settleMessage(
  child: LaunchedChild,
  options: LaunchOptions,
  resolve: (result: LaunchResult) => void,
  message: ServiceMessage | undefined,
): Promise<void> {
  if (message?.kind !== "ready" || child.pid === undefined) {
    const failure = message?.kind === "failed" ? message : undefined;

    await giveUp(child, options, resolve, {
      reason: failure?.reason ?? "the proxy sent an answer this version does not understand",
      fix: failure?.fix ?? "run with --foreground to see the error",
    });
    return;
  }

  if (child.connected) {
    child.disconnect();
  }

  child.unref();
  resolve({ isOk: true, address: message.address, pid: child.pid });
}

// why: a child that failed or timed out is ended and its record removed, so a failed start leaves no orphan behind (SPEC)
async function giveUp(
  child: LaunchedChild,
  options: LaunchOptions,
  resolve: (result: LaunchResult) => void,
  failure: { reason: string; fix: string },
): Promise<void> {
  child.kill();

  if (child.pid !== undefined) {
    await removePidRecord(options.settingsDirectory, child.pid);
  }

  resolve({ isOk: false, ...failure });
}

function readServiceMessage(message: unknown): ServiceMessage | undefined {
  const kind = readString(message, ["kind"]);
  const address = readString(message, ["address"]);
  const reason = readString(message, ["reason"]);
  const fix = readString(message, ["fix"]);

  if (kind === "ready" && address !== undefined) {
    const ready: ServiceMessage = { kind, address };

    return ready;
  }

  const failed: ServiceMessage | undefined =
    kind === "failed" && reason !== undefined && fix !== undefined
      ? { kind, reason, fix }
      : undefined;

  return failed;
}

export type {
  ChildSpawner,
  LaunchEntry,
  LaunchedChild,
  LaunchOptions,
  LaunchResult,
  ServiceMessage,
};
export { ADOPT_SESSIONS_FLAG, launchService };
