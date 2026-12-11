import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fileSystem from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CODE_PARAMETER } from "./access.page.ts";
import { type CommandRunner, runCommand } from "./autostart.contract.ts";
import { writeAtomic } from "./file.write.ts";
import { composePowerShellArguments } from "./launcher.windows.ts";

type OpenCommand = { command: string; args: string[] };

type BrowserKind = "chromium" | "other";

type DefaultBrowser = { executable: string; kind: BrowserKind };

// why: a page link with a one-time code is written to a file, so the command line carries only the file
type PageLocation = { kind: "address"; address: string } | { kind: "file"; file: string };

type PageOpenOptions = {
  platform: NodeJS.Platform;
  launchFolder: string;
  onFailure: (address: string) => void;
  systemRoot?: string;
  runner?: CommandRunner;
  start?: (opener: OpenCommand, onError: () => void) => void;
  now?: () => number;
};

const URL_HANDLER = "url.dll,FileProtocolHandler";
const REDIRECT_PREFIX = "open-";
const REDIRECT_SUFFIX = ".html";
// why: a code lives 120 s and works once, so a redirect file older than that holds nothing that still opens the page
const REDIRECT_LIFETIME_MS = 120_000;
// why: PowerShell's first start can take several seconds on a cold machine, and the page waits on it
const BROWSER_LOOKUP_TIMEOUT_MS = 10_000;
// why: these browsers take --app=<url> and open the page in a window of its own, with no address bar
const CHROMIUM_EXECUTABLES = new Set([
  "chrome.exe",
  "msedge.exe",
  "brave.exe",
  "vivaldi.exe",
  "chromium.exe",
]);
const COMMAND_EXECUTABLE = /^\s*(?:"([^"]+)"|(\S.*?\.exe)(?=\s|$))/i;
const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  '"': "&quot;",
  "<": "&lt;",
  ">": "&gt;",
};
// why: Windows keeps the http default as a ProgId per user, and the ProgId's open command names the browser; [Console] is set to UTF-8 so a path with accents reaches Node whole
const DEFAULT_BROWSER_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
  "$choice = Get-ItemProperty -LiteralPath 'Registry::HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice' -Name ProgId",
  "$command = (Get-Item -LiteralPath ('Registry::HKEY_CLASSES_ROOT\\' + $choice.ProgId + '\\shell\\open\\command')).GetValue('')",
  "[Console]::Out.Write($command)",
].join("\n");

// why: the one-time link must not sit in any process's command line, where another local user can read it (/proc, ps), so it goes through an owner-only file that redirects to it (SPEC 5)
async function openPage(target: string, options: PageOpenOptions): Promise<void> {
  await sweepRedirects(options);
  const location = await placeTarget(target, options);
  const browser = options.platform === "win32" ? await findDefaultBrowser(options) : undefined;
  const opener = selectOpener(location, options.platform, browser, options.systemRoot);
  const start = options.start ?? startDetached;

  start(opener, () => options.onFailure(target));
}

// why: a caller that does not wait still learns of a failure, as the address to open by hand
function openPageReporting(target: string, options: PageOpenOptions): Promise<void> {
  const opened = openPage(target, options).catch(() => options.onFailure(target));

  return opened;
}

// why: a write cut short leaves open-<id>.html.<id>.tmp, which holds the code too, so the sweep takes those as well
async function sweepRedirects(options: PageOpenOptions): Promise<void> {
  const now = options.now ?? Date.now;
  const names = await fileSystem.readdir(options.launchFolder).catch(() => []);
  const redirects = names.filter(
    (name) => name.startsWith(REDIRECT_PREFIX) && name.includes(REDIRECT_SUFFIX),
  );

  for (const name of redirects) {
    const file = path.join(options.launchFolder, name);
    const stats = await fileSystem.stat(file).catch(() => undefined);
    const isExpired = stats !== undefined && now() - stats.mtimeMs > REDIRECT_LIFETIME_MS;

    if (isExpired) {
      await fileSystem.rm(file, { force: true }).catch(() => undefined);
    }
  }
}

// why: a file that cannot be written must not push the code back onto a command line, so the page opens without it and says how to get in
async function placeTarget(target: string, options: PageOpenOptions): Promise<PageLocation> {
  const address = new URL(target);

  if (!address.searchParams.has(CODE_PARAMETER)) {
    const plain: PageLocation = { kind: "address", address: target };

    return plain;
  }

  const file = path.join(
    options.launchFolder,
    `${REDIRECT_PREFIX}${randomUUID()}${REDIRECT_SUFFIX}`,
  );
  const written = await writeAtomic(file, composeRedirect(target), "private");

  if (!written.isOk) {
    address.searchParams.delete(CODE_PARAMETER);
    const withoutCode: PageLocation = { kind: "address", address: address.toString() };

    return withoutCode;
  }

  const placed: PageLocation = { kind: "file", file };

  return placed;
}

function composeRedirect(target: string): string {
  const escaped = target.replace(/[&"<>]/g, (character) => HTML_ESCAPES[character] ?? character);
  const page = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="referrer" content="no-referrer">',
    `<meta http-equiv="refresh" content="0;url=${escaped}">`,
    "<title>flex-patchbay</title>",
    "</head>",
    `<body><a href="${escaped}">Open flex-patchbay</a></body>`,
    "</html>",
    "",
  ].join("\n");

  return page;
}

// why: a .html file opens with the .html association, which can differ from the http default browser, so the http browser is started directly; any failure falls back to the system opener
async function findDefaultBrowser(options: PageOpenOptions): Promise<DefaultBrowser | undefined> {
  const runner = options.runner ?? runCommand;
  const powershell = path.win32.join(
    options.systemRoot ?? process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );

  try {
    const output = await runner(powershell, composePowerShellArguments(DEFAULT_BROWSER_SCRIPT), {
      timeoutMs: BROWSER_LOOKUP_TIMEOUT_MS,
    });
    const browser = parseBrowserCommand(output.stdout);
    const isPresent =
      browser !== undefined &&
      (await fileSystem.access(browser.executable).then(
        () => true,
        () => false,
      ));
    const found = isPresent ? browser : undefined;

    return found;
  } catch {
    return undefined;
  }
}

function parseBrowserCommand(command: string): DefaultBrowser | undefined {
  const match = COMMAND_EXECUTABLE.exec(command);
  const executable = match?.[1] ?? match?.[2];

  if (executable === undefined || !executable.toLowerCase().endsWith(".exe")) {
    return undefined;
  }

  const name = path.win32.basename(executable).toLowerCase();
  const kind: BrowserKind = CHROMIUM_EXECUTABLES.has(name) ? "chromium" : "other";
  const browser: DefaultBrowser = { executable, kind };

  return browser;
}

// why: rundll32 hands a path or address to its default handler, called by its System32 path because a Git or MSYS shell shadows Windows tools on PATH; explorer.exe opened Documents for an address with a query
function selectOpener(
  location: PageLocation,
  platform: NodeJS.Platform,
  browser?: DefaultBrowser,
  systemRoot = process.env.SystemRoot ?? "C:\\Windows",
): OpenCommand {
  const pathOrAddress = location.kind === "file" ? location.file : location.address;

  if (platform === "win32" && browser !== undefined) {
    const url = location.kind === "file" ? pathToFileURL(location.file).href : location.address;
    const args = browser.kind === "chromium" ? [`--app=${url}`] : [url];
    const browserOpener: OpenCommand = { command: browser.executable, args };

    return browserOpener;
  }

  if (platform === "win32") {
    const rundll = path.win32.join(systemRoot, "System32", "rundll32.exe");
    const windowsOpener: OpenCommand = { command: rundll, args: [URL_HANDLER, pathOrAddress] };

    return windowsOpener;
  }

  if (platform === "darwin") {
    const macOpener: OpenCommand = { command: "open", args: [pathOrAddress] };

    return macOpener;
  }

  const linuxOpener: OpenCommand = { command: "xdg-open", args: [pathOrAddress] };

  return linuxOpener;
}

function startDetached(opener: OpenCommand, onError: () => void): void {
  const child = spawn(opener.command, opener.args, { detached: true, stdio: "ignore" });

  child.once("error", onError);
  child.unref();
}

export type { DefaultBrowser, OpenCommand, PageLocation, PageOpenOptions };
export { composeRedirect, openPage, openPageReporting, parseBrowserCommand, selectOpener };
