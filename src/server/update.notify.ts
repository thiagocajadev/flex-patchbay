import { type CommandRunner, describeCommandFailure } from "./autostart.contract.ts";
import { composePowerShellArguments, quotePowerShell } from "./windows.powershell.ts";

type StopNotice = { version: string; fix: string };

type NotifyPlace = { platform: NodeJS.Platform; runner: CommandRunner };

type NotifyCommand = { file: string; args: string[] };

const NOTICE_TITLE = "flex-patchbay is stopped";
// why: a balloon lives only while its PowerShell process does, so the script waits this long before it leaves
const BALLOON_SECONDS = 10;
// why: PowerShell's cold start plus the balloon's own life
const NOTIFY_TIMEOUT_MS = 30_000;
const MS_PER_SECOND = 1000;

// why: no proxy runs after a stop, so no page can say it; the system notification reaches the person when it happens (SPEC Q6)
async function notifyStop(notice: StopNotice, place: NotifyPlace): Promise<string | undefined> {
  const message = `The update to ${notice.version} left the proxy stopped. Fix: ${notice.fix}`;
  const command = composeNotifyCommand(message, place.platform);

  if (command === undefined) {
    const unsupported = `this system (${place.platform}) has no notification flex-patchbay can show`;

    return unsupported;
  }

  try {
    await place.runner(command.file, command.args, { timeoutMs: NOTIFY_TIMEOUT_MS });

    return undefined;
  } catch (error) {
    const failed = describeCommandFailure(error);

    return failed;
  }
}

function composeNotifyCommand(
  message: string,
  platform: NodeJS.Platform,
): NotifyCommand | undefined {
  const commands: Partial<Record<NodeJS.Platform, () => NotifyCommand>> = {
    win32: () => ({ file: "powershell.exe", args: ["-Sta", ...composeBalloonArgs(message)] }),
    // why: the text travels as arguments to the script, so no quoting inside AppleScript is needed
    darwin: () => ({
      file: "osascript",
      args: [
        "-e",
        "on run argv",
        "-e",
        "display notification (item 2 of argv) with title (item 1 of argv)",
        "-e",
        "end run",
        NOTICE_TITLE,
        message,
      ],
    }),
    // why: a desktop without notify-send on PATH fails with ENOENT, which the caller logs
    linux: () => ({
      file: "notify-send",
      args: ["--urgency=critical", "--", NOTICE_TITLE, message],
    }),
  };
  const command = commands[platform]?.();

  return command;
}

function composeBalloonArgs(message: string): string[] {
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "Add-Type -AssemblyName System.Drawing",
    "$balloon = New-Object System.Windows.Forms.NotifyIcon",
    "$balloon.Icon = [System.Drawing.SystemIcons]::Warning",
    "$balloon.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Warning",
    `$balloon.BalloonTipTitle = ${quotePowerShell(NOTICE_TITLE)}`,
    `$balloon.BalloonTipText = ${quotePowerShell(message)}`,
    "$balloon.Visible = $true",
    `$balloon.ShowBalloonTip(${BALLOON_SECONDS * MS_PER_SECOND})`,
    `Start-Sleep -Seconds ${BALLOON_SECONDS}`,
    "$balloon.Dispose()",
  ].join("\n");
  const args = composePowerShellArguments(script);

  return args;
}

export type { StopNotice };
export { notifyStop };
