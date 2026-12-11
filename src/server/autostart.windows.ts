import path from "node:path";
import {
  AUTOSTART_NAME,
  type Autostart,
  type AutostartChange,
  type AutostartState,
  type CommandRunner,
  describeCommandFailure,
  OFF,
  ON,
  type ServiceLaunch,
} from "./autostart.contract.ts";

type WindowsAutostartOptions = {
  runner: CommandRunner;
  launch: ServiceLaunch;
  systemRoot?: string;
};

const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";

// why: per-user Run needs no admin; reg.exe and conhost.exe are called by their System32 path because a Git or MSYS shell shadows Windows tools on PATH
function createWindowsAutostart(options: WindowsAutostartOptions): Autostart {
  const systemFolder = path.win32.join(
    options.systemRoot ?? process.env.SystemRoot ?? "C:\\Windows",
    "System32",
  );
  const registryTool = path.win32.join(systemFolder, "reg.exe");

  const read = async (): Promise<AutostartState> => {
    try {
      await options.runner(registryTool, ["query", RUN_KEY, "/v", AUTOSTART_NAME]);

      return ON;
    } catch {
      return OFF;
    }
  };

  const enable = async (): Promise<AutostartChange> => {
    const command = composeRunCommand(systemFolder, options.launch);
    const args = ["add", RUN_KEY, "/v", AUTOSTART_NAME, "/t", "REG_SZ", "/d", command, "/f"];
    const changed = await changeRegistry(() => options.runner(registryTool, args), ON);

    return changed;
  };

  const disable = async (): Promise<AutostartChange> => {
    if ((await read()).state === "off") {
      const alreadyOff: AutostartChange = { isOk: true, value: OFF };

      return alreadyOff;
    }

    const args = ["delete", RUN_KEY, "/v", AUTOSTART_NAME, "/f"];
    const changed = await changeRegistry(() => options.runner(registryTool, args), OFF);

    return changed;
  };

  const autostart: Autostart = { read, enable, disable };

  return autostart;
}

// why: node.exe is a console program, so a Run entry that starts it opens a terminal window; conhost --headless gives it a console nobody sees (checked live on Windows 11, 2026-11-26)
function composeRunCommand(systemFolder: string, launch: ServiceLaunch): string {
  const parts = [
    path.win32.join(systemFolder, "conhost.exe"),
    "--headless",
    launch.nodePath,
    launch.cliFile,
    "--service",
    "--port",
    String(launch.port),
  ];
  const command = parts.map(quoteWhenSpaced).join(" ");

  return command;
}

function quoteWhenSpaced(part: string): string {
  const quoted = /[\s"]/.test(part) ? `"${part.replaceAll('"', "")}"` : part;

  return quoted;
}

async function changeRegistry(
  change: () => Promise<unknown>,
  expected: AutostartState,
): Promise<AutostartChange> {
  try {
    await change();
    const changed: AutostartChange = { isOk: true, value: expected };

    return changed;
  } catch (error) {
    const failed: AutostartChange = {
      isOk: false,
      reason: `the Windows Run entry could not be changed (${describeCommandFailure(error)})`,
      fix: `check that reg.exe can write ${RUN_KEY}`,
    };

    return failed;
  }
}

export { composeRunCommand, createWindowsAutostart, quoteWhenSpaced, RUN_KEY };
