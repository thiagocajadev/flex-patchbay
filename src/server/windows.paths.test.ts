import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type { CommandRunner, ServiceLaunch } from "./autostart.contract.ts";
import { createWindowsAutostart } from "./autostart.windows.ts";
import { restrictToOwner } from "./file.write.ts";
import { startTray, type TrayChild } from "./tray.windows.ts";

// why: CI runs these modules on Linux and macOS, where the default node:path joins with "/"; the posix module stands in for that host here, on any machine
vi.mock("node:path", async () => {
  const actual = await vi.importActual<typeof import("node:path")>("node:path");

  return { ...actual.posix, default: actual.posix };
});

const toolCalls = vi.hoisted(() => [] as string[]);

vi.mock("node:child_process", async () => {
  const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
  const execFile = (
    file: string,
    _args: readonly string[],
    _options: object,
    callback: (error: null, result: { stdout: string; stderr: string }) => void,
  ) => {
    toolCalls.push(file);
    callback(null, { stdout: '"host\\runner","S-1-5-21-1000"', stderr: "" });
  };

  return { ...actual, execFile, default: { ...actual, execFile } };
});

const SYSTEM_ROOT = "C:\\Windows";

const LAUNCH: ServiceLaunch = {
  nodePath: "C:\\Program Files\\nodejs\\node.exe",
  cliFile: "C:\\tools\\cli.js",
  port: 4180,
};

describe("Windows paths on a host whose default path style is posix", () => {
  it("calls powershell.exe and conhost.exe by backslash System32 paths", async () => {
    const calls: { file: string; args: readonly string[] }[] = [];
    const runner: CommandRunner = async (file, args) => {
      calls.push({ file, args });
      const output = { stdout: "", stderr: "" };

      return output;
    };
    const autostart = createWindowsAutostart({ runner, launch: LAUNCH, systemRoot: SYSTEM_ROOT });

    await autostart.enable();
    const actualTool = calls[0]?.file;
    const encodedScript = calls[0]?.args.at(-1) ?? "";
    const actualScript = Buffer.from(encodedScript, "base64").toString("utf16le");

    const expectedTool = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    const expectedCommand =
      'C:\\Windows\\System32\\conhost.exe --headless "C:\\Program Files\\nodejs\\node.exe" ' +
      "C:\\tools\\cli.js --service --port 4180";

    expect(actualTool).toBe(expectedTool);
    expect(actualScript).toContain(`'${expectedCommand}'`);
  });

  it("starts the tray's PowerShell by a backslash System32 path", () => {
    const started: string[] = [];
    const child: TrayChild = {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      once: (event, listener) => new EventEmitter().once(event, listener),
      kill: () => true,
    };

    startTray({
      onCommand: () => undefined,
      onFailure: () => undefined,
      systemRoot: SYSTEM_ROOT,
      spawnTray: (file) => {
        started.push(file);

        return child;
      },
    });
    const actual = started[0];

    const expected = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";

    expect(actual).toBe(expected);
  });

  it("calls whoami.exe and icacls.exe by backslash System32 paths", async () => {
    await restrictToOwner("C:\\settings\\.env", "win32");
    const actual = [...toolCalls];

    const systemRoot = process.env.SystemRoot ?? SYSTEM_ROOT;
    const whoami = `${systemRoot}\\System32\\whoami.exe`;
    const expected = [whoami, whoami, `${systemRoot}\\System32\\icacls.exe`];

    expect(actual).toEqual(expected);
  });
});
