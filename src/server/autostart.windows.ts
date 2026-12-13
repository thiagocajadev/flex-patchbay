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
import {
  composePowerShellArguments,
  POWERSHELL_TIMEOUT_MS,
  quotePowerShell,
} from "./windows.powershell.ts";

type WindowsAutostartOptions = {
  runner: CommandRunner;
  launch: ServiceLaunch;
  systemRoot?: string;
};

type RegistryRequest =
  | { method: "GetStringValue" }
  | { method: "SetStringValue"; value: string }
  | { method: "DeleteValue" };

const RUN_SUBKEY = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_KEY = `HKCU\\${RUN_SUBKEY}`;
// why: StdRegProv names hives by number, and 0x80000003 is HKEY_USERS
const HKEY_USERS = 2147483651;
// why: StdRegProv answers 2 for a value that is not there, which leaves a delete with nothing to do
const ACCEPTED_RETURNS: Record<RegistryRequest["method"], string> = {
  GetStringValue: "0, 2",
  SetStringValue: "0",
  DeleteValue: "0, 2",
};

// why: a child of an MSIX-packaged app (the Claude desktop app) writes HKCU into the app's private copy, which logon never reads; WMI runs outside the package and reaches the real hive
function createWindowsAutostart(options: WindowsAutostartOptions): Autostart {
  // why: a Git or MSYS shell shadows Windows tools on PATH
  const systemFolder = path.win32.join(
    options.systemRoot ?? process.env.SystemRoot ?? "C:\\Windows",
    "System32",
  );
  const powershell = path.win32.join(systemFolder, "WindowsPowerShell", "v1.0", "powershell.exe");
  const askRegistry = async (request: RegistryRequest) => {
    const args = composePowerShellArguments(composeRegistryScript(request));
    const answer = await options.runner(powershell, args, { timeoutMs: POWERSHELL_TIMEOUT_MS });

    return answer;
  };

  const read = async (): Promise<AutostartState> => {
    try {
      const answer = await askRegistry({ method: "GetStringValue" });
      const state = answer.stdout.trim() === "on" ? ON : OFF;

      return state;
    } catch {
      return OFF;
    }
  };

  const enable = async (): Promise<AutostartChange> => {
    const command = composeRunCommand(systemFolder, options.launch);
    const changed = await changeRegistry(
      () => askRegistry({ method: "SetStringValue", value: command }),
      ON,
    );

    return changed;
  };

  const disable = async (): Promise<AutostartChange> => {
    if ((await read()).state === "off") {
      const alreadyOff: AutostartChange = { isOk: true, value: OFF };

      return alreadyOff;
    }

    const changed = await changeRegistry(() => askRegistry({ method: "DeleteValue" }), OFF);

    return changed;
  };

  const autostart: Autostart = { read, enable, disable };

  return autostart;
}

// why: an encoded command reports errors as CLIXML, so each failure writes one plain line for describeCommandFailure; values stay single-quoted literals
function composeRegistryScript(request: RegistryRequest): string {
  // why: SetStringValue does not create a missing Run key (a fresh profile), as reg add did
  const valueLines =
    request.method === "SetStringValue"
      ? [
          "  $created = Invoke-CimMethod -Namespace root/default -ClassName StdRegProv -MethodName CreateKey -Arguments $key",
          '  if ($created.ReturnValue -ne 0) { throw "StdRegProv CreateKey returned $($created.ReturnValue)" }',
          `  $arguments.sValue = ${quotePowerShell(request.value)}`,
        ]
      : [];
  const answerLine =
    request.method === "GetStringValue"
      ? [
          "if ($result.ReturnValue -eq 0) { [Console]::Out.WriteLine('on') } else { [Console]::Out.WriteLine('off') }",
        ]
      : [];
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "try {",
    "  $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
    `  $key = @{ hDefKey = [uint32]${HKEY_USERS}; sSubKeyName = ($sid + ${quotePowerShell(`\\${RUN_SUBKEY}`)}) }`,
    `  $arguments = $key + @{ sValueName = ${quotePowerShell(AUTOSTART_NAME)} }`,
    ...valueLines,
    `  $result = Invoke-CimMethod -Namespace root/default -ClassName StdRegProv -MethodName ${request.method} -Arguments $arguments`,
    "} catch {",
    "  [Console]::Error.WriteLine($_.Exception.Message)",
    "  exit 1",
    "}",
    `if (@(${ACCEPTED_RETURNS[request.method]}) -notcontains $result.ReturnValue) {`,
    `  [Console]::Error.WriteLine("StdRegProv ${request.method} returned $($result.ReturnValue)")`,
    "  exit 1",
    "}",
    ...answerLine,
  ].join("\n");

  return script;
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
      fix: `check that PowerShell can reach WMI (StdRegProv) and write ${RUN_KEY}`,
    };

    return failed;
  }
}

export { composeRunCommand, createWindowsAutostart, HKEY_USERS, quoteWhenSpaced, RUN_KEY };
