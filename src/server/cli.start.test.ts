import { execFileSync, spawn, spawnSync } from "node:child_process";
import fileSystem from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { selectOpener } from "./browser.open.ts";
import { parseCliCommand } from "./cli.start.ts";

const CLI_FILE = fileURLToPath(new URL("./cli.start.ts", import.meta.url));
const PACKAGE_FILE = new URL("../../package.json", import.meta.url);
const packageVersion: string = JSON.parse(fileSystem.readFileSync(PACKAGE_FILE, "utf8")).version;
const START_TIMEOUT_MS = 10_000;

describe("parseCliCommand", () => {
  it("prints the package version for --version", () => {
    const argv = ["--version"];

    const expected = { kind: "reply", reply: { exitCode: 0, text: packageVersion } };
    const actual = parseCliCommand(argv, {});

    expect(actual).toEqual(expected);
  });

  it("prints the help for --help", () => {
    const argv = ["--help"];

    const expectedUsage = "Usage: flex-patchbay [options]";
    const actual = parseCliCommand(argv, {});
    const actualText = actual.kind === "reply" ? actual.reply.text : "";

    expect(actualText).toContain(expectedUsage);
  });

  it("starts on port 4180 and opens the page when no option is given", () => {
    const argv: string[] = [];

    const expected = { kind: "start", port: 4180, shouldOpen: true };
    const actual = parseCliCommand(argv, {});

    expect(actual).toEqual(expected);
  });

  it("reads the port from the environment, and --port wins over it", () => {
    const environment = { FLEX_PATCHBAY_PORT: "4300" };

    const expectedFromEnvironment = { kind: "start", port: 4300, shouldOpen: true };
    const expectedFromFlag = { kind: "start", port: 4400, shouldOpen: false };
    const actualFromEnvironment = parseCliCommand([], environment);
    const actualFromFlag = parseCliCommand(["--port=4400", "--no-open"], environment);

    expect(actualFromEnvironment).toEqual(expectedFromEnvironment);
    expect(actualFromFlag).toEqual(expectedFromFlag);
  });

  it("refuses a port that is not a whole number in range", () => {
    const argv = ["--port", "99999"];

    const expectedExitCode = 2;
    const expectedHint = "--port must be a whole number from 0 to 65535";
    const actual = parseCliCommand(argv, {});
    const actualReply = actual.kind === "reply" ? actual.reply : undefined;

    expect(actualReply?.exitCode).toBe(expectedExitCode);
    expect(actualReply?.text).toContain(expectedHint);
  });

  it("refuses an unknown option with a usage exit code", () => {
    const argv = ["--serve"];

    const expectedExitCode = 2;
    const expectedHint = 'Unknown option "--serve"';
    const actual = parseCliCommand(argv, {});
    const actualReply = actual.kind === "reply" ? actual.reply : undefined;

    expect(actualReply?.exitCode).toBe(expectedExitCode);
    expect(actualReply?.text).toContain(expectedHint);
  });
});

describe("selectOpener", () => {
  it("picks the system opener of each platform", () => {
    const address = "http://127.0.0.1:4180";

    const expectedCommands = ["explorer.exe", "open", "xdg-open"];
    const actualCommands = (["win32", "darwin", "linux"] as const).map(
      (platform) => selectOpener(address, platform).command,
    );

    expect(actualCommands).toEqual(expectedCommands);
  });
});

describe("flex-patchbay bin", () => {
  it("writes the version to stdout when run as a process", () => {
    const argv = [CLI_FILE, "--version"];

    const expected = `${packageVersion}\n`;
    const actual = execFileSync(process.execPath, argv, { encoding: "utf8" });

    expect(actual).toBe(expected);
  });

  it("writes an unknown option to stderr and exits with 2", () => {
    const argv = [CLI_FILE, "--serve"];

    const expectedStatus = 2;
    const expectedHasStderr = true;
    const actual = spawnSync(process.execPath, argv, { encoding: "utf8" });
    const actualHasStderr = actual.stderr.includes("Unknown option");

    expect(actual.status).toBe(expectedStatus);
    expect(actualHasStderr).toBe(expectedHasStderr);
  });

  it("starts the server and prints its loopback address", async () => {
    const home = fileSystem.mkdtempSync(path.join(os.tmpdir(), "flex-patchbay-cli-"));
    const child = spawn(process.execPath, [CLI_FILE, "--port", "0", "--no-open"], {
      env: { ...process.env, FLEX_PATCHBAY_HOME: home, FLEX_PATCHBAY_PORT: undefined },
    });

    const banner = await new Promise<string>((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error(`no banner: ${output}`)), START_TIMEOUT_MS);

      child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString();

        if (output.includes("Press Ctrl+C")) {
          clearTimeout(timer);
          resolve(output);
        }
      });
    });

    child.kill();
    fileSystem.rmSync(home, { recursive: true, force: true });

    const expectedAddress = /is running at http:\/\/127\.0\.0\.1:\d+/;
    const expectedFolder = `Settings folder: ${home}`;

    expect(banner).toMatch(expectedAddress);
    expect(banner).toContain(expectedFolder);
  });
});
