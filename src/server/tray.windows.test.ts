import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { TRAY_SCRIPT } from "./tray.script.ts";
import { composeTrayArgs, startTray, type TrayChild, type TrayCommand } from "./tray.windows.ts";

function createFakeTrayChild() {
  const events = new EventEmitter();
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const received: string[] = [];
  stdin.on("data", (chunk: Buffer) =>
    received.push(...chunk.toString("utf8").split("\n").filter(Boolean)),
  );
  const child: TrayChild = {
    stdin,
    stdout,
    once: (event, listener) => events.once(event, listener),
    kill: () => true,
  };
  const fake = { child, events, stdout, stdin, received };

  return fake;
}

function waitForLines(): Promise<void> {
  const settled = new Promise<void>((resolve) => setImmediate(resolve));

  return settled;
}

describe("Windows tray", () => {
  it("starts Windows PowerShell hidden by its System32 path with the encoded script", () => {
    const fake = createFakeTrayChild();
    const started: { file: string; args: readonly string[] }[] = [];

    startTray({
      onCommand: () => undefined,
      onFailure: () => undefined,
      systemRoot: "C:\\Windows",
      iconFile: "C:\\npm\\flex-patchbay\\dist\\web\\icons\\flex-patchbay.ico",
      spawnTray: (file, args) => {
        started.push({ file, args });

        return fake.child;
      },
    });
    const actualArgs = started[0]?.args ?? [];
    const actualEncoded = actualArgs.at(-1) ?? "";
    const actualScript = Buffer.from(actualEncoded, "base64").toString("utf16le");

    const expectedFile = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";

    expect(started[0]?.file).toBe(expectedFile);
    expect(actualArgs).toContain("Hidden");
    expect(actualScript).toContain(TRAY_SCRIPT);
    expect(
      actualScript.startsWith(
        "$iconFile = 'C:\\npm\\flex-patchbay\\dist\\web\\icons\\flex-patchbay.ico'",
      ),
    ).toBe(true);
  });

  it("turns the tray's menu lines into commands and ignores anything else", async () => {
    const fake = createFakeTrayChild();
    const commands: TrayCommand[] = [];

    startTray({
      onCommand: (command) => commands.push(command),
      onFailure: () => undefined,
      spawnTray: () => fake.child,
    });
    fake.stdout.write("ready\nopen\nautostart on\nrm -rf /\nrestart\nupdate\nquit\n");
    await waitForLines();

    const expected = ["open", "autostart on", "restart", "update", "quit"];

    expect(commands).toEqual(expected);
  });

  it("sends the autostart state to the tray and closes its stdin on close", async () => {
    const fake = createFakeTrayChild();
    const tray = startTray({
      onCommand: () => undefined,
      onFailure: () => undefined,
      spawnTray: () => fake.child,
    });

    tray.showAutostart("unavailable");
    tray.close();
    tray.showAutostart("on");
    await waitForLines();

    const expected = ["autostart unavailable"];
    const actualEnded = fake.stdin.writableEnded;

    expect(fake.received).toEqual(expected);
    expect(actualEnded).toBe(true);
  });

  it("sends a plain version to show the update item, and hides it for anything else", async () => {
    const fake = createFakeTrayChild();
    const tray = startTray({
      onCommand: () => undefined,
      onFailure: () => undefined,
      spawnTray: () => fake.child,
    });

    tray.showUpdate("0.18.0");
    tray.showUpdate("0.18.0\nquit");
    tray.showUpdate(undefined);
    await waitForLines();

    const expected = ["update 0.18.0", "update none", "update none"];

    expect(fake.received).toEqual(expected);
  });

  it("reports a tray that dies while the service runs, but not one the service closed", () => {
    const dying = createFakeTrayChild();
    const closing = createFakeTrayChild();
    const failures: string[] = [];

    startTray({
      onCommand: () => undefined,
      onFailure: (reason) => failures.push(reason),
      spawnTray: () => dying.child,
    });
    const closed = startTray({
      onCommand: () => undefined,
      onFailure: (reason) => failures.push(reason),
      spawnTray: () => closing.child,
    });
    dying.events.emit("exit", 1);
    closed.close();
    closing.events.emit("exit", 0);

    const expected = ["the tray stopped with exit code 1"];

    expect(failures).toEqual(expected);
  });

  it("reports a tray that cannot start", () => {
    const fake = createFakeTrayChild();
    const failures: string[] = [];

    startTray({
      onCommand: () => undefined,
      onFailure: (reason) => failures.push(reason),
      spawnTray: () => fake.child,
    });
    fake.events.emit("error", new Error("spawn powershell.exe ENOENT"));

    const expectedHint = "the tray could not start";

    expect(failures[0]).toContain(expectedHint);
  });

  it("keeps the encoded command under the Windows command-line limit", () => {
    const windowsCommandLineLimit = 32_767;

    const actualLength = composeTrayArgs("C:\\icons\\flex-patchbay.ico").join(" ").length;

    expect(actualLength).toBeLessThan(windowsCommandLineLimit);
  });
});
