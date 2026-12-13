import fileSystem from "node:fs";
import type { CliReply } from "./cli.service.ts";

type StartMode = "background" | "foreground" | "service";

type CliCommand =
  | { kind: "reply"; reply: CliReply }
  | {
      kind: "start";
      port: number;
      shouldOpen: boolean;
      mode: StartMode;
      shouldAdoptSessions?: true;
    }
  | { kind: "status"; port: number }
  | { kind: "stop"; port: number }
  | { kind: "autostart"; port: number; enabled: boolean }
  | { kind: "shortcut"; port: number; enabled: boolean }
  | { kind: "update"; port: number }
  | { kind: "update auto"; port: number; enabled: boolean };

const PACKAGE_FILE = new URL("../../package.json", import.meta.url);
const EXIT_OK = 0;
const EXIT_USAGE = 2;
const DEFAULT_PORT = 4180;
const HIGHEST_PORT = 65_535;
const PORT_VARIABLE = "FLEX_PATCHBAY_PORT";
const PORT_TEXT = /^\d+$/;
const VERSION_FLAGS = new Set(["-v", "--version"]);
const HELP_FLAGS = new Set(["-h", "--help"]);
const PORT_FLAG = "--port";
const NO_OPEN_FLAG = "--no-open";
const FOREGROUND_FLAG = "--foreground";
const SERVICE_FLAG = "--service";
// why: set only by a restarting service for its successor, so it stays out of --help
const ADOPT_SESSIONS_FLAG = "--adopt-sessions";
const SWITCH_VALUES: ReadonlyMap<string, boolean> = new Map([
  ["on", true],
  ["off", false],
]);

function parseCliCommand(
  argv: readonly string[],
  environment: Readonly<Record<string, string | undefined>>,
): CliCommand {
  const [first] = argv;
  const version = readPackageVersion();

  if (first !== undefined && VERSION_FLAGS.has(first)) {
    const versionCommand: CliCommand = {
      kind: "reply",
      reply: { exitCode: EXIT_OK, text: version },
    };

    return versionCommand;
  }

  if (first !== undefined && HELP_FLAGS.has(first)) {
    const helpCommand: CliCommand = {
      kind: "reply",
      reply: { exitCode: EXIT_OK, text: composeHelpText(version) },
    };

    return helpCommand;
  }

  const command = parseCommandWords(argv, environment);

  return command;
}

type ParsedOptions = {
  words: string[];
  portText: string;
  portSource: string;
  shouldOpen: boolean;
  mode: StartMode;
  shouldAdoptSessions: boolean;
};

function parseCommandWords(
  argv: readonly string[],
  environment: Readonly<Record<string, string | undefined>>,
): CliCommand {
  const options = readOptions(argv, environment);

  if ("kind" in options) {
    return options;
  }

  const port = Number(options.portText);

  if (!PORT_TEXT.test(options.portText) || port > HIGHEST_PORT) {
    const badPort = usageError(
      `${options.portSource} must be a whole number from 0 to ${HIGHEST_PORT}, got "${options.portText}".`,
    );

    return badPort;
  }

  const command = composeCommand(options, port);

  return command;
}

function readOptions(
  argv: readonly string[],
  environment: Readonly<Record<string, string | undefined>>,
): ParsedOptions | CliCommand {
  const options: ParsedOptions = {
    words: [],
    portText: environment[PORT_VARIABLE] ?? String(DEFAULT_PORT),
    portSource: environment[PORT_VARIABLE] === undefined ? PORT_FLAG : PORT_VARIABLE,
    shouldOpen: true,
    mode: "background",
    shouldAdoptSessions: false,
  };

  for (let position = 0; position < argv.length; position += 1) {
    const option = argv[position] ?? "";
    const flags: Record<string, () => void> = {
      [NO_OPEN_FLAG]: () => {
        options.shouldOpen = false;
      },
      [FOREGROUND_FLAG]: () => {
        options.mode = "foreground";
      },
      [SERVICE_FLAG]: () => {
        options.mode = "service";
      },
      [ADOPT_SESSIONS_FLAG]: () => {
        options.shouldAdoptSessions = true;
      },
    };

    if (option in flags) {
      flags[option]?.();
      continue;
    }

    if (option === PORT_FLAG || option.startsWith(`${PORT_FLAG}=`)) {
      const isInline = option.includes("=");

      options.portText = isInline ? option.slice(PORT_FLAG.length + 1) : (argv[position + 1] ?? "");
      options.portSource = PORT_FLAG;
      position += isInline ? 0 : 1;
      continue;
    }

    if (option.startsWith("-")) {
      return usageError(
        `Unknown option "${option}". Run "flex-patchbay --help" to list the options.`,
      );
    }

    options.words.push(option);
  }

  return options;
}

function composeCommand(options: ParsedOptions, port: number): CliCommand {
  const [word, value, extra, beyond] = options.words;
  const isFlagless = options.mode === "background";

  if (word === undefined && options.shouldAdoptSessions && options.mode !== "service") {
    const misplaced = usageError(`${ADOPT_SESSIONS_FLAG} is used only with ${SERVICE_FLAG}.`);

    return misplaced;
  }

  if (word === undefined) {
    const adoption = options.shouldAdoptSessions ? { shouldAdoptSessions: true as const } : {};
    const start: CliCommand = {
      kind: "start",
      port,
      shouldOpen: options.shouldOpen,
      mode: options.mode,
      ...adoption,
    };

    return start;
  }

  if ((word === "status" || word === "stop") && value === undefined && isFlagless) {
    const query: CliCommand = { kind: word, port };

    return query;
  }

  if (word === "update" && isFlagless) {
    const update = composeUpdateCommand(port, value, extra, beyond);

    if (update !== undefined) {
      return update;
    }
  }

  const enabled = value === undefined ? undefined : SWITCH_VALUES.get(value);
  const isSwitch = word === "autostart" || word === "shortcut";

  if (isSwitch && enabled !== undefined && extra === undefined && isFlagless) {
    const switched: CliCommand = { kind: word, port, enabled };

    return switched;
  }

  const unknown = usageError(
    `Unknown command "${options.words.join(" ")}". Run "flex-patchbay --help" to list the commands.`,
  );

  return unknown;
}

function composeUpdateCommand(
  port: number,
  value: string | undefined,
  setting: string | undefined,
  beyond: string | undefined,
): CliCommand | undefined {
  if (value === undefined) {
    const update: CliCommand = { kind: "update", port };

    return update;
  }

  const enabled = setting === undefined ? undefined : SWITCH_VALUES.get(setting);
  const automatic: CliCommand | undefined =
    value === "auto" && enabled !== undefined && beyond === undefined
      ? { kind: "update auto", port, enabled }
      : undefined;

  return automatic;
}

function usageError(text: string): CliCommand {
  const failed: CliCommand = { kind: "reply", reply: { exitCode: EXIT_USAGE, text } };

  return failed;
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
    "Usage: flex-patchbay [command] [options]",
    "",
    "With no command, starts the proxy in the background, opens the settings page and",
    "returns the terminal. If the proxy already runs, it opens the page; if another",
    "version runs, it restarts it on this one.",
    "",
    "Commands:",
    "  status           Show whether the proxy runs, where, and since when",
    "  stop             Stop the proxy",
    "  autostart on     Start the proxy when you log in (needs npm i -g flex-patchbay)",
    "  autostart off    Do not start the proxy when you log in",
    "  shortcut on      Add flex-patchbay to the Start menu, Applications or the app",
    "                   menu, so system search finds it (needs npm i -g flex-patchbay)",
    "  shortcut off     Remove that app shortcut",
    "  update           Install the newest version now; the proxy restarts on it,",
    "                   and goes back to this version if the new one does not start",
    "  update auto on   Install new versions on their own, 72 h after release",
    "  update auto off  Only tell you about new versions (the default)",
    "",
    "Options:",
    `  --port <number>  Port on 127.0.0.1 (default ${DEFAULT_PORT}, or ${PORT_VARIABLE})`,
    "  --no-open        Do not open the settings page in the browser",
    "  --foreground     Run in this terminal until Ctrl+C, as before 0.9.0",
    "  -h, --help       Show this help",
    "  -v, --version    Show the version",
  ].join("\n");

  return helpText;
}

export type { CliCommand, StartMode };
export { parseCliCommand, readPackageVersion };
