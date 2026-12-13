import fileSystem from "node:fs/promises";
import path from "node:path";
import { type CommandRunner, describeCommandFailure } from "./autostart.contract.ts";
import { parseJson, readString } from "./json.read.ts";
import { parseStableVersion } from "./update.policy.ts";

type InstallResult = { isOk: true } | { isOk: false; reason: string };

const PACKAGE_NAME = "flex-patchbay";
// why: a cold npm cache on a slow link can take minutes; past this the proxy is started again on whatever is installed
const INSTALL_TIMEOUT_MS = 5 * 60_000;
const PACKAGE_MANIFEST = "package.json";
const MASKED = "***";
// why: the update process logs without the vault, so a registry credential npm echoes is masked here: URL user info, _auth and _authToken values, bearer tokens and npm tokens
const CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /(?<=\/\/)[^/\s:@]+:[^@\s]+(?=@)/g,
  /(?<=_auth(?:Token)?=)\S+/gi,
  /(?<=Bearer\s+)\S+/gi,
  /npm_[A-Za-z0-9]{20,}/g,
];

// why: the exact version, never a range or a tag, and --ignore-scripts so no install script of this package or a dependency runs (SPEC); the version joins a shell command line only after it reads as plain digits and dots
function composeInstallCommand(version: string): string | undefined {
  const isStable = parseStableVersion(version) !== undefined;
  const command = isStable
    ? `npm install -g ${PACKAGE_NAME}@${version} --ignore-scripts`
    : undefined;

  return command;
}

async function installExactVersion(runner: CommandRunner, version: string): Promise<InstallResult> {
  const command = composeInstallCommand(version);

  if (command === undefined) {
    const refused: InstallResult = {
      isOk: false,
      reason: `"${version}" is not a plain release version such as 1.2.3`,
    };

    return refused;
  }

  try {
    await runner(command, [], { shell: true, timeoutMs: INSTALL_TIMEOUT_MS });
    const installed: InstallResult = { isOk: true };

    return installed;
  } catch (error) {
    const failed: InstallResult = {
      isOk: false,
      reason: `npm install ${PACKAGE_NAME}@${version} failed: ${maskRegistryCredentials(describeCommandFailure(error))}`,
    };

    return failed;
  }
}

function maskRegistryCredentials(text: string): string {
  const masked = CREDENTIAL_PATTERNS.reduce(
    (current, pattern) => current.replace(pattern, MASKED),
    text,
  );

  return masked;
}

async function readInstalledVersion(packageRoot: string): Promise<string | undefined> {
  const text = await fileSystem
    .readFile(path.join(packageRoot, PACKAGE_MANIFEST), "utf8")
    .catch(() => "");
  const version = readString(parseJson(text), ["version"]);

  return version;
}

export type { InstallResult };
export {
  composeInstallCommand,
  installExactVersion,
  maskRegistryCredentials,
  readInstalledVersion,
};
