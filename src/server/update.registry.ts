import { type CommandRunner, describeCommandFailure } from "./autostart.contract.ts";
import { parseJson, readPath, readString } from "./json.read.ts";
import { maskRegistryCredentials } from "./update.install.ts";
import type { PublishedVersion } from "./update.policy.ts";

type RegistryAnswer = { isOk: true; latest: PublishedVersion } | { isOk: false; reason: string };

// why: a fixed command line with no input, since npm is a .cmd shim that Windows runs through a shell; npm reads the user's own registry and proxy settings
const VIEW_COMMAND = "npm view flex-patchbay@latest version time deprecated --json";
const VIEW_TIMEOUT_MS = 30_000;

// why: a registry that does not answer leaves the last known state alone, so this returns a reason instead of throwing (SPEC)
async function findLatestVersion(runner: CommandRunner): Promise<RegistryAnswer> {
  try {
    const listed = await runner(VIEW_COMMAND, [], { shell: true, timeoutMs: VIEW_TIMEOUT_MS });
    const answer = readRegistryAnswer(listed.stdout);

    return answer;
  } catch (error) {
    const isTimedOut = (error as { killed?: boolean }).killed === true;
    const detail = isTimedOut
      ? `no answer within ${VIEW_TIMEOUT_MS / 1000} s`
      : maskRegistryCredentials(describeCommandFailure(error)).trim();
    const failed: RegistryAnswer = { isOk: false, reason: `npm view did not answer: ${detail}` };

    return failed;
  }
}

function readRegistryAnswer(text: string): RegistryAnswer {
  const parsed = parseJson(text);
  const version = readString(parsed, ["version"]);
  const publishedAt = version === undefined ? undefined : readString(parsed, ["time", version]);

  if (version === undefined || publishedAt === undefined || Number.isNaN(Date.parse(publishedAt))) {
    const unreadable: RegistryAnswer = {
      isOk: false,
      reason: "npm view answered without a version and its publish time",
    };

    return unreadable;
  }

  const deprecated = readPath(parsed, ["deprecated"]);
  const isDeprecated = typeof deprecated === "string" && deprecated !== "";
  const answer: RegistryAnswer = { isOk: true, latest: { version, publishedAt, isDeprecated } };

  return answer;
}

export type { RegistryAnswer };
export { findLatestVersion, readRegistryAnswer, VIEW_COMMAND };
