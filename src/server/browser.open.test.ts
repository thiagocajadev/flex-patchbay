import fileSystem from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommandRunner } from "./autostart.contract.ts";
import {
  composeRedirect,
  type OpenCommand,
  openPage,
  openPageReporting,
  type PageOpenOptions,
  parseBrowserCommand,
  selectOpener,
} from "./browser.open.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";

const ENTRY = "http://127.0.0.1:4180/?code=Ab3_x-9";
const CODE = "Ab3_x-9";
const BRAVE_COMMAND =
  '"C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe" --single-argument %1';

let folder: string;
let launchFolder: string;

beforeEach(async () => {
  folder = await createScratchFolder("browser-open");
  launchFolder = path.join(folder, "launch");
});

afterEach(async () => {
  await removeScratchFolder(folder);
});

// why: records what would be started instead of opening a real browser
function createOpenRecorder(overrides: Partial<PageOpenOptions> = {}) {
  const started: OpenCommand[] = [];
  const failures: string[] = [];
  const options: PageOpenOptions = {
    platform: "linux",
    launchFolder,
    onFailure: (address) => failures.push(address),
    start: (opener) => started.push(opener),
    ...overrides,
  };
  const recorder = { options, started, failures };

  return recorder;
}

async function listRedirects(): Promise<string[]> {
  const names = await fileSystem.readdir(launchFolder).catch(() => []);

  return names;
}

describe("selectOpener", () => {
  it("picks the system opener of each platform when no browser is known", () => {
    const location = { kind: "address", address: "http://127.0.0.1:4180" } as const;

    const expectedCommands = ["C:\\Windows\\System32\\rundll32.exe", "open", "xdg-open"];
    const actualCommands = (["win32", "darwin", "linux"] as const).map(
      (platform) => selectOpener(location, platform, undefined, "C:\\Windows").command,
    );

    expect(actualCommands).toEqual(expectedCommands);
  });

  it("hands Windows a redirect file through url.dll, not explorer.exe", () => {
    const location = { kind: "file", file: "C:\\Users\\dev\\launch\\open-1.html" } as const;

    const expectedArgs = ["url.dll,FileProtocolHandler", location.file];
    const actualArgs = selectOpener(location, "win32", undefined, "C:\\Windows").args;

    expect(actualArgs).toEqual(expectedArgs);
  });

  it("opens a Chromium default browser as an app window, and any other with the file URL", () => {
    const file = path.join(folder, "open-1.html");
    const location = { kind: "file", file } as const;
    const fileUrl = pathToFileURL(file).href;

    const actualChromium = selectOpener(location, "win32", {
      executable: "C:\\brave.exe",
      kind: "chromium",
    });
    const actualOther = selectOpener(location, "win32", {
      executable: "C:\\firefox.exe",
      kind: "other",
    });

    expect(actualChromium).toEqual({ command: "C:\\brave.exe", args: [`--app=${fileUrl}`] });
    expect(actualOther).toEqual({ command: "C:\\firefox.exe", args: [fileUrl] });
  });
});

describe("parseBrowserCommand", () => {
  it("reads the browser from its open command and tells Chromium apart", () => {
    const firefox = '"C:\\Program Files\\Mozilla Firefox\\firefox.exe" -osint -url "%1"';
    const unquoted = "C:\\Program Files\\Vivaldi\\Application\\vivaldi.exe %1";

    const actual = [BRAVE_COMMAND, firefox, unquoted, "not a command", ""].map(parseBrowserCommand);

    const expected = [
      {
        executable: "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
        kind: "chromium",
      },
      { executable: "C:\\Program Files\\Mozilla Firefox\\firefox.exe", kind: "other" },
      { executable: "C:\\Program Files\\Vivaldi\\Application\\vivaldi.exe", kind: "chromium" },
      undefined,
      undefined,
    ];

    expect(actual).toEqual(expected);
  });
});

describe("composeRedirect", () => {
  it("redirects at once to the entry, escaped for an attribute", () => {
    const actual = composeRedirect('http://127.0.0.1:4180/?code=a&b="<x>"');

    const expected =
      '<meta http-equiv="refresh" content="0;url=http://127.0.0.1:4180/?code=a&amp;b=&quot;&lt;x&gt;&quot;">';

    expect(actual).toContain(expected);
    expect(actual).toContain('<meta name="referrer" content="no-referrer">');
  });
});

describe("openPage", () => {
  it("keeps the one-time code off the command line by opening a redirect file", async () => {
    const open = createOpenRecorder();

    await openPage(ENTRY, open.options);
    const [redirect] = await listRedirects();
    const file = path.join(launchFolder, redirect ?? "");
    const actualText = await fileSystem.readFile(file, "utf8");
    const actualCommandLine = JSON.stringify(open.started);

    expect(redirect).toMatch(/^open-[0-9a-f-]+\.html$/);
    expect(actualText).toContain(ENTRY);
    expect(actualCommandLine).not.toContain(CODE);
    expect(open.started).toEqual([{ command: "xdg-open", args: [file] }]);
  });

  it("restricts the redirect file to its owner", async () => {
    const open = createOpenRecorder();

    await openPage(ENTRY, open.options);
    const [redirect] = await listRedirects();
    const stats = await fileSystem.stat(path.join(launchFolder, redirect ?? ""));

    if (process.platform !== "win32") {
      expect(stats.mode & 0o777).toBe(0o600);
    }

    expect(stats.isFile()).toBe(true);
  });

  it("opens an address without a code directly, with no file", async () => {
    const open = createOpenRecorder({ platform: "darwin" });

    await openPage("http://127.0.0.1:4180/", open.options);
    const actualFiles = await listRedirects();

    expect(open.started).toEqual([{ command: "open", args: ["http://127.0.0.1:4180/"] }]);
    expect(actualFiles).toEqual([]);
  });

  it("opens the page without its code when the redirect file cannot be written", async () => {
    await fileSystem.writeFile(launchFolder, "a file where the folder should be");
    const open = createOpenRecorder();

    await openPage(ENTRY, open.options);

    expect(open.started).toEqual([{ command: "xdg-open", args: ["http://127.0.0.1:4180/"] }]);
  });

  it("sweeps redirect files older than a code's life and keeps fresh ones", async () => {
    const stale = path.join(launchFolder, "open-stale.html");
    const fresh = path.join(launchFolder, "open-fresh.html");
    const other = path.join(launchFolder, "notes.txt");
    const cutShort = path.join(launchFolder, "open-cut.html.0b1c.tmp");
    const hourAgo = new Date(Date.now() - 3_600_000);

    await fileSystem.mkdir(launchFolder, { recursive: true });
    await Promise.all(
      [stale, fresh, other, cutShort].map((file) => fileSystem.writeFile(file, "x")),
    );
    await fileSystem.utimes(stale, hourAgo, hourAgo);
    await fileSystem.utimes(cutShort, hourAgo, hourAgo);
    await fileSystem.utimes(other, hourAgo, hourAgo);
    const open = createOpenRecorder();

    await openPage("http://127.0.0.1:4180/", open.options);
    const actual = (await listRedirects()).sort();

    expect(actual).toEqual(["notes.txt", "open-fresh.html"]);
  });

  it("starts the Windows default browser it found as an app window", async () => {
    const brave = path.join(folder, "brave.exe");
    await fileSystem.writeFile(brave, "");
    const runner: CommandRunner = async () => ({
      stdout: `"${brave}" --single-argument %1`,
      stderr: "",
    });
    const open = createOpenRecorder({ platform: "win32", runner });

    await openPage(ENTRY, open.options);
    const [redirect] = await listRedirects();
    const fileUrl = pathToFileURL(path.join(launchFolder, redirect ?? "")).href;

    expect(open.started).toEqual([{ command: brave, args: [`--app=${fileUrl}`] }]);
  });

  it("falls back to url.dll when the default browser cannot be read or is gone", async () => {
    const failing: CommandRunner = async () => {
      throw new Error("PowerShell failed");
    };
    const missing: CommandRunner = async () => ({
      stdout: BRAVE_COMMAND.replace("C:", "Z:"),
      stderr: "",
    });
    const opens = [
      createOpenRecorder({ platform: "win32", runner: failing, systemRoot: "C:\\Windows" }),
      createOpenRecorder({ platform: "win32", runner: missing, systemRoot: "C:\\Windows" }),
    ];

    for (const open of opens) {
      await openPage("http://127.0.0.1:4180/", open.options);
    }

    const actual = opens.map((open) => open.started[0]?.command);

    expect(actual).toEqual([
      "C:\\Windows\\System32\\rundll32.exe",
      "C:\\Windows\\System32\\rundll32.exe",
    ]);
  });

  it("reports the target when the page cannot be opened at all", async () => {
    const open = createOpenRecorder();

    await openPageReporting("not an address", open.options);

    expect(open.failures).toEqual(["not an address"]);
  });

  it("reports the target when the opener cannot start", async () => {
    const open = createOpenRecorder({ start: (_opener, onError) => onError() });

    await openPage(ENTRY, open.options);

    expect(open.failures).toEqual([ENTRY]);
  });
});
