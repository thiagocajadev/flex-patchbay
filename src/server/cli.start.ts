#!/usr/bin/env node

import fileSystem from "node:fs";
import { listenApp } from "./app.server.ts";
import { openBrowser } from "./browser.open.ts";
import { formatSettingsError } from "./settings.contract.ts";
import { currentSettingsHost, resolveSettingsDir } from "./settings.resolve.ts";

type CliReply = {
  exitCode: number;
  text: string;
};

type CliCommand =
  | { kind: "reply"; reply: CliReply }
  | { kind: "start"; port: number; shouldOpen: boolean };

const PACKAGE_FILE = new URL("../../package.json", import.meta.url);
const EXIT_OK = 0;
const EXIT_FAILURE = 1;
const EXIT_USAGE = 2;
const DEFAULT_PORT = 4180;
const HIGHEST_PORT = 65_535;
const PORT_VARIABLE = "FLEX_PATCHBAY_PORT";
const PORT_TEXT = /^\d+$/;
const VERSION_FLAGS = new Set(["-v", "--version"]);
const HELP_FLAGS = new Set(["-h", "--help"]);
const PORT_FLAG = "--port";
const NO_OPEN_FLAG = "--no-open";

async function startCli(argv: readonly string[]): Promise<void> {
  const command = parseCliCommand(argv, process.env);

  if (command.kind === "reply") {
    writeReply(command.reply);
    return;
  }

  await startServer(command);
}

function parseCliCommand(
  argv: readonly string[],
  environment: Readonly<Record<string, string | undefined>>,
): CliCommand {
  const [option] = argv;
  const version = readPackageVersion();

  if (option !== undefined && VERSION_FLAGS.has(option)) {
    const versionCommand: CliCommand = {
      kind: "reply",
      reply: { exitCode: EXIT_OK, text: version },
    };

    return versionCommand;
  }

  if (option !== undefined && HELP_FLAGS.has(option)) {
    const helpCommand: CliCommand = {
      kind: "reply",
      reply: { exitCode: EXIT_OK, text: composeHelpText(version) },
    };

    return helpCommand;
  }

  const startCommand = parseStartOptions(argv, environment);

  return startCommand;
}

function parseStartOptions(
  argv: readonly string[],
  environment: Readonly<Record<string, string | undefined>>,
): CliCommand {
  let portText = environment[PORT_VARIABLE] ?? String(DEFAULT_PORT);
  let portSource = environment[PORT_VARIABLE] === undefined ? PORT_FLAG : PORT_VARIABLE;
  let shouldOpen = true;

  for (let position = 0; position < argv.length; position += 1) {
    const option = argv[position] ?? "";

    if (option === NO_OPEN_FLAG) {
      shouldOpen = false;
      continue;
    }

    if (option === PORT_FLAG || option.startsWith(`${PORT_FLAG}=`)) {
      const isInline = option.includes("=");

      portText = isInline ? option.slice(PORT_FLAG.length + 1) : (argv[position + 1] ?? "");
      portSource = PORT_FLAG;
      position += isInline ? 0 : 1;
      continue;
    }

    const unknown = usageError(
      `Unknown option "${option}". Run "flex-patchbay --help" to list the options.`,
    );

    return unknown;
  }

  const port = Number(portText);

  if (!PORT_TEXT.test(portText) || port > HIGHEST_PORT) {
    const badPort = usageError(
      `${portSource} must be a whole number from 0 to ${HIGHEST_PORT}, got "${portText}".`,
    );

    return badPort;
  }

  const start: CliCommand = { kind: "start", port, shouldOpen };

  return start;
}

function usageError(text: string): CliCommand {
  const failed: CliCommand = { kind: "reply", reply: { exitCode: EXIT_USAGE, text } };

  return failed;
}

async function startServer(command: { port: number; shouldOpen: boolean }): Promise<void> {
  const directory = resolveSettingsDir(currentSettingsHost());

  if (!directory.isOk) {
    writeReply({ exitCode: EXIT_FAILURE, text: formatSettingsError(directory.error) });
    return;
  }

  const listening = await listenApp({
    settingsDirectory: directory.value,
    version: readPackageVersion(),
    port: command.port,
  });

  if (!listening.isOk) {
    writeReply({ exitCode: EXIT_FAILURE, text: `${listening.reason}. Fix: ${listening.fix}` });
    return;
  }

  const banner = [
    `flex-patchbay ${readPackageVersion()} is running at ${listening.address}`,
    `Settings folder: ${directory.value}`,
    "Press Ctrl+C to stop.",
  ].join("\n");

  process.stdout.write(`${banner}\n`);
  stopOnSignal(listening.close);

  if (command.shouldOpen) {
    openBrowser(listening.address, process.platform, (address) => {
      process.stdout.write(`Open ${address} in your browser.\n`);
    });
  }
}

function stopOnSignal(close: () => Promise<void>): void {
  const stop = () => {
    void close().then(() => {
      process.exitCode = EXIT_OK;
    });
  };

  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

function writeReply(reply: CliReply): void {
  const output = reply.exitCode === EXIT_OK ? process.stdout : process.stderr;

  output.write(`${reply.text}\n`);
  process.exitCode = reply.exitCode;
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
    "Usage: flex-patchbay [options]",
    "",
    "Starts the local proxy and opens the settings page.",
    "",
    "Options:",
    `  --port <number>  Port on 127.0.0.1 (default ${DEFAULT_PORT}, or ${PORT_VARIABLE})`,
    "  --no-open        Do not open the settings page in the browser",
    "  -h, --help       Show this help",
    "  -v, --version    Show the version",
  ].join("\n");

  return helpText;
}

if (import.meta.main) {
  await startCli(process.argv.slice(2));
}

export type { CliCommand };
export { parseCliCommand };
