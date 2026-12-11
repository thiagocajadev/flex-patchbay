import { execFile } from "node:child_process";
import { promisify } from "node:util";

type AutostartState =
  | { state: "on" }
  | { state: "off" }
  | { state: "unavailable"; reason: string; installCommand: string };

// why: the app shortcut makes a desktop item besides the Start menu one, and a desktop it cannot write is reported without undoing the rest (SPEC 1)
type AutostartChange =
  | { isOk: true; value: AutostartState; desktopFailure?: string }
  | { isOk: false; reason: string; fix: string };

type Autostart = {
  read: () => Promise<AutostartState>;
  enable: () => Promise<AutostartChange>;
  disable: () => Promise<AutostartChange>;
};

type CommandOutput = { stdout: string; stderr: string };

type CommandRunner = (
  file: string,
  args: readonly string[],
  options?: { shell?: boolean; timeoutMs?: number },
) => Promise<CommandOutput>;

type ServiceLaunch = { nodePath: string; cliFile: string; port: number };

const INSTALL_COMMAND = "npm i -g flex-patchbay";
const AUTOSTART_NAME = "flex-patchbay";
const ON: AutostartState = { state: "on" };
const OFF: AutostartState = { state: "off" };
const COMMAND_TIMEOUT_MS = 5000;
const runFile = promisify(execFile);

// why: a cold npm or a stuck system tool must not hold /api/server, the probe or the tray for longer than a few seconds
const runCommand: CommandRunner = async (file, args, options) => {
  const output = await runFile(file, [...args], {
    windowsHide: true,
    shell: options?.shell ?? false,
    timeout: options?.timeoutMs ?? COMMAND_TIMEOUT_MS,
  });

  return output;
};

function describeCommandFailure(error: unknown): string {
  const failed = error as NodeJS.ErrnoException & { stderr?: string };
  const toolText = (failed.stderr ?? "").trim().split(/\r?\n/)[0] ?? "";
  const detail = toolText === "" ? (failed.code ?? failed.message) : toolText;

  return detail;
}

export type {
  Autostart,
  AutostartChange,
  AutostartState,
  CommandOutput,
  CommandRunner,
  ServiceLaunch,
};
export { AUTOSTART_NAME, describeCommandFailure, INSTALL_COMMAND, OFF, ON, runCommand };
