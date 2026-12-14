import { describe, expect, it } from "vitest";
import type { CommandRunner } from "./autostart.contract.ts";
import { notifyStop } from "./update.notify.ts";

const NOTICE = {
  version: "0.18.0",
  fix: `run "npm i -g flex-patchbay@0.17.1", then "flex-patchbay"`,
};

function createRunner(failure?: Error) {
  const calls: { file: string; args: readonly string[] }[] = [];
  const runner: CommandRunner = async (file, args) => {
    calls.push({ file, args });

    if (failure !== undefined) {
      throw failure;
    }

    return { stdout: "", stderr: "" };
  };
  const fake = { runner, calls };

  return fake;
}

function decodePowerShell(args: readonly string[]): string {
  const encoded = args.at(-1) ?? "";
  const script = Buffer.from(encoded, "base64").toString("utf16le");

  return script;
}

describe("notifyStop", () => {
  it("shows a Windows balloon with the fix, its quotes kept literal", async () => {
    const fake = createRunner();

    const actual = await notifyStop(NOTICE, { platform: "win32", runner: fake.runner });
    const actualCall = fake.calls[0];
    const actualScript = decodePowerShell(actualCall?.args ?? []);

    expect(actual).toBeUndefined();
    expect(actualCall?.file).toBe("powershell.exe");
    expect(actualCall?.args).toContain("-Sta");
    expect(actualScript).toContain("ShowBalloonTip");
    expect(actualScript).toContain(
      `'The update to 0.18.0 left the proxy stopped. Fix: ${NOTICE.fix}'`,
    );
  });

  it("passes the text to osascript as arguments on macOS", async () => {
    const fake = createRunner();

    await notifyStop(NOTICE, { platform: "darwin", runner: fake.runner });
    const actualCall = fake.calls[0];

    expect(actualCall?.file).toBe("osascript");
    expect(actualCall?.args.at(-2)).toBe("flex-patchbay is stopped");
    expect(actualCall?.args.at(-1)).toContain(NOTICE.fix);
  });

  it("uses notify-send on Linux and answers why it was not shown", async () => {
    const missing = Object.assign(new Error("spawn notify-send ENOENT"), { code: "ENOENT" });
    const fake = createRunner(missing);

    const actual = await notifyStop(NOTICE, { platform: "linux", runner: fake.runner });
    const actualCall = fake.calls[0];

    expect(actualCall?.file).toBe("notify-send");
    expect(actualCall?.args.slice(-2)).toEqual(["flex-patchbay is stopped", expect.any(String)]);
    expect(actual).toBe("ENOENT");
  });

  it("answers that a system without a notification tool shows nothing", async () => {
    const fake = createRunner();

    const actual = await notifyStop(NOTICE, { platform: "freebsd", runner: fake.runner });

    expect(actual).toContain("freebsd");
    expect(fake.calls).toEqual([]);
  });
});
