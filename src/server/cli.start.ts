#!/usr/bin/env node

import fileSystem from "node:fs";

type CliReply = {
  exitCode: number;
  text: string;
};

const PACKAGE_FILE = new URL("../../package.json", import.meta.url);
const EXIT_OK = 0;
const EXIT_USAGE = 2;
const VERSION_FLAGS = new Set(["-v", "--version"]);
const HELP_FLAGS = new Set(["-h", "--help"]);

function startCli(argv: readonly string[]): void {
  const reply = composeCliReply(argv);
  const output = reply.exitCode === EXIT_OK ? process.stdout : process.stderr;

  output.write(`${reply.text}\n`);
  process.exitCode = reply.exitCode;
}

function composeCliReply(argv: readonly string[]): CliReply {
  const [option] = argv;
  const version = readPackageVersion();

  if (option !== undefined && VERSION_FLAGS.has(option)) {
    const versionReply = { exitCode: EXIT_OK, text: version };

    return versionReply;
  }

  if (option === undefined || HELP_FLAGS.has(option)) {
    const helpReply = { exitCode: EXIT_OK, text: composeHelpText(version) };

    return helpReply;
  }

  const unknownReply = {
    exitCode: EXIT_USAGE,
    text: `Unknown option "${option}". Run "flex-patchbay --help" to list the options.`,
  };

  return unknownReply;
}

function readPackageVersion(): string {
  const packageText = fileSystem.readFileSync(PACKAGE_FILE, "utf8");
  const packageManifest: { version: string } = JSON.parse(packageText);
  const { version } = packageManifest;

  return version;
}

function composeHelpText(version: string): string {
  const helpText = [
    `flex-patchbay ${version}`,
    "",
    "Usage: flex-patchbay [option]",
    "",
    "Options:",
    "  -h, --help      Show this help",
    "  -v, --version   Show the version",
  ].join("\n");

  return helpText;
}

if (import.meta.main) {
  startCli(process.argv.slice(2));
}

export { composeCliReply };
