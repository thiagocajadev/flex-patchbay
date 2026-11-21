import { execFileSync, spawnSync } from "node:child_process";
import fileSystem from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { composeCliReply } from "./cli.start.ts";

const CLI_FILE = fileURLToPath(new URL("./cli.start.ts", import.meta.url));
const PACKAGE_FILE = new URL("../../package.json", import.meta.url);
const packageVersion: string = JSON.parse(fileSystem.readFileSync(PACKAGE_FILE, "utf8")).version;

describe("composeCliReply", () => {
  it("prints the package version for --version", () => {
    const argv = ["--version"];

    const expected = { exitCode: 0, text: packageVersion };
    const actual = composeCliReply(argv);

    expect(actual).toEqual(expected);
  });

  it("prints the help when no option is given", () => {
    const argv: string[] = [];

    const expectedExitCode = 0;
    const expectedUsage = "Usage: flex-patchbay [option]";
    const actual = composeCliReply(argv);

    expect(actual.exitCode).toBe(expectedExitCode);
    expect(actual.text).toContain(expectedUsage);
  });

  it("refuses an unknown option with a usage exit code", () => {
    const argv = ["--serve"];

    const expectedExitCode = 2;
    const expectedHint = 'Unknown option "--serve"';
    const actual = composeCliReply(argv);

    expect(actual.exitCode).toBe(expectedExitCode);
    expect(actual.text).toContain(expectedHint);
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
});
