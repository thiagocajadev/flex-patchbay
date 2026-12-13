import { spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { AutostartState } from "./autostart.contract.ts";
import { composeTrayScript } from "./tray.script.ts";
import { parseStableVersion } from "./update.policy.ts";

type TrayCommand =
  | "open"
  | "status"
  | "menu"
  | "autostart on"
  | "autostart off"
  | "restart"
  | "update"
  | "quit";

type TrayChild = {
  stdin: Writable | null;
  stdout: Readable | null;
  once: (event: "exit" | "error", listener: (...args: unknown[]) => void) => unknown;
  kill: () => boolean;
};

type TraySpawner = (file: string, args: readonly string[]) => TrayChild;

type TrayOptions = {
  onCommand: (command: TrayCommand) => void;
  onFailure: (reason: string) => void;
  spawnTray?: TraySpawner;
  systemRoot?: string;
  iconFile?: string;
};

type Tray = {
  showAutostart: (state: AutostartState["state"]) => void;
  showUpdate: (version: string | undefined) => void;
  close: () => void;
};

const TRAY_COMMANDS: ReadonlySet<string> = new Set<TrayCommand>([
  "open",
  "status",
  "menu",
  "autostart on",
  "autostart off",
  "restart",
  "update",
  "quit",
]);

const spawnHidden: TraySpawner = (file, args) => {
  const child = spawn(file, [...args], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });

  return child;
};

function startTray(options: TrayOptions): Tray {
  const powershell = path.win32.join(
    options.systemRoot ?? process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const child = (options.spawnTray ?? spawnHidden)(powershell, composeTrayArgs(options.iconFile));
  let isClosed = false;

  child.once("error", (error) => options.onFailure(`the tray could not start (${String(error)})`));
  // why: a tray that dies while the service runs (a failed Add-Type, an error in the script) leaves a line in the log instead of a silently missing icon
  child.once("exit", (code) => {
    if (!isClosed && code !== 0) {
      options.onFailure(`the tray stopped with exit code ${String(code)}`);
    }

    isClosed = true;
  });
  child.stdin?.on("error", () => undefined);
  readTrayLines(child, options.onCommand);

  const showAutostart = (state: AutostartState["state"]) => {
    if (!isClosed) {
      child.stdin?.write(`autostart ${state}\n`);
    }
  };

  // why: the version comes from the registry and joins a line protocol, so only plain digits and dots reach the tray
  const showUpdate = (version: string | undefined) => {
    const isPlain = version !== undefined && parseStableVersion(version) !== undefined;
    const line = isPlain ? `update ${version}` : "update none";

    if (!isClosed) {
      child.stdin?.write(`${line}\n`);
    }
  };

  const close = () => {
    isClosed = true;
    child.stdin?.end();
  };

  const tray: Tray = { showAutostart, showUpdate, close };

  return tray;
}

// why: -EncodedCommand carries the script without a file on disk, and -Sta gives Windows Forms the thread model it needs
function composeTrayArgs(iconFile?: string): string[] {
  const encoded = Buffer.from(composeTrayScript(iconFile), "utf16le").toString("base64");
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-Sta",
    "-ExecutionPolicy",
    "Bypass",
    "-WindowStyle",
    "Hidden",
    "-EncodedCommand",
    encoded,
  ];

  return args;
}

function readTrayLines(child: TrayChild, onCommand: (command: TrayCommand) => void): void {
  if (child.stdout === null) {
    return;
  }

  const lines = readline.createInterface({ input: child.stdout });

  lines.on("line", (line) => {
    const command = line.trim();

    if (TRAY_COMMANDS.has(command)) {
      onCommand(command as TrayCommand);
    }
  });
}

export type { Tray, TrayChild, TrayCommand, TraySpawner };
export { composeTrayArgs, startTray };
