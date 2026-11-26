import fileSystem from "node:fs/promises";
import path from "node:path";
import {
  type Autostart,
  type AutostartChange,
  type AutostartState,
  type CommandRunner,
  describeCommandFailure,
  OFF,
  ON,
  type ServiceLaunch,
} from "./autostart.contract.ts";

type UnixAutostartOptions = {
  platform: "darwin" | "linux";
  homeDirectory: string;
  environment: Readonly<Record<string, string | undefined>>;
  runner: CommandRunner;
  launch: ServiceLaunch;
};

type EntryPlace = { file: string; contents: string; describe: string };

const AGENT_LABEL = "dev.flex-patchbay";
const UNIT_NAME = "flex-patchbay.service";

// why: launchd and systemd keep the process themselves, so the entry runs --foreground instead of the detached launcher (PLAN D4); not checked live (SPEC 1A)
function createUnixAutostart(options: UnixAutostartOptions): Autostart {
  const place = composeEntryPlace(options);
  const isLinux = options.platform === "linux";

  const read = async (): Promise<AutostartState> => {
    const hasFile = await fileSystem.access(place.file).then(
      () => true,
      () => false,
    );
    const state = hasFile ? ON : OFF;

    return state;
  };

  const enable = async (): Promise<AutostartChange> => {
    const changed = await changeEntry(place, async () => {
      await fileSystem.mkdir(path.dirname(place.file), { recursive: true });
      await fileSystem.writeFile(place.file, place.contents, "utf8");

      if (isLinux) {
        await options.runner("systemctl", ["--user", "enable", UNIT_NAME]);
      }
    });
    const result: AutostartChange = changed ?? { isOk: true, value: ON };

    return result;
  };

  const disable = async (): Promise<AutostartChange> => {
    const changed = await changeEntry(place, async () => {
      if (isLinux && (await read()).state === "on") {
        await options.runner("systemctl", ["--user", "disable", UNIT_NAME]);
      }

      await fileSystem.rm(place.file, { force: true });
    });
    const result: AutostartChange = changed ?? { isOk: true, value: OFF };

    return result;
  };

  const autostart: Autostart = { read, enable, disable };

  return autostart;
}

function composeEntryPlace(options: UnixAutostartOptions): EntryPlace {
  const args = [
    options.launch.nodePath,
    options.launch.cliFile,
    "--foreground",
    "--no-open",
    "--port",
    String(options.launch.port),
  ];

  if (options.platform === "darwin") {
    const agent: EntryPlace = {
      file: path.posix.join(
        options.homeDirectory,
        "Library",
        "LaunchAgents",
        `${AGENT_LABEL}.plist`,
      ),
      contents: composeLaunchAgent(args),
      describe: "the LaunchAgent",
    };

    return agent;
  }

  const configHome = options.environment.XDG_CONFIG_HOME?.startsWith("/")
    ? options.environment.XDG_CONFIG_HOME
    : path.posix.join(options.homeDirectory, ".config");
  const unit: EntryPlace = {
    file: path.posix.join(configHome, "systemd", "user", UNIT_NAME),
    contents: composeUserUnit(args),
    describe: "the systemd user unit",
  };

  return unit;
}

function composeLaunchAgent(args: readonly string[]): string {
  const programArguments = args.map((arg) => `    <string>${escapeXml(arg)}</string>`).join("\n");
  const plist = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${AGENT_LABEL}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    programArguments,
    "  </array>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "</dict>",
    "</plist>",
    "",
  ].join("\n");

  return plist;
}

function escapeXml(text: string): string {
  const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  return escaped;
}

function composeUserUnit(args: readonly string[]): string {
  const execStart = args.map((arg) => `"${arg.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`);
  const unit = [
    "[Unit]",
    "Description=flex-patchbay local proxy",
    "",
    "[Service]",
    `ExecStart=${execStart.join(" ")}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");

  return unit;
}

async function changeEntry(
  place: EntryPlace,
  change: () => Promise<void>,
): Promise<AutostartChange | undefined> {
  try {
    await change();

    return undefined;
  } catch (error) {
    const failed: AutostartChange = {
      isOk: false,
      reason: `${place.describe} could not be changed (${describeCommandFailure(error)})`,
      fix: `check that ${place.file} can be written`,
    };

    return failed;
  }
}

export { createUnixAutostart };
