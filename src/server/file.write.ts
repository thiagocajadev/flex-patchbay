import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fileSystem from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { SettingsResult } from "./settings.contract.ts";

type FileAccess = "private" | "encrypted" | "inherited";

type WriteFailure = { code: string | undefined; detail: string | undefined };

const OWNER_ONLY_MODE = 0o600;
const SID_PATTERN = /"(S-1-[0-9-]+)"/;
const runFile = promisify(execFile);
// why: a Git or MSYS shell puts its own whoami first on PATH, so the Windows tools are called by their System32 path
const SYSTEM_FOLDER = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
let currentUserSid: Promise<string> | undefined;

// why: the empty temporary file is restricted before the secret goes in, and the rename keeps that access on the final name
async function writeAtomic(
  file: string,
  contents: string,
  access: FileAccess = "inherited",
): Promise<SettingsResult<undefined>> {
  const temporary = `${file}.${randomUUID()}.tmp`;

  try {
    await fileSystem.mkdir(path.dirname(file), { recursive: true });
    await fileSystem.writeFile(temporary, "", { encoding: "utf8", mode: OWNER_ONLY_MODE });

    if (access !== "inherited") {
      await restrictOrTolerate(temporary, access);
    }

    await fileSystem.writeFile(temporary, contents, { encoding: "utf8" });
    await fileSystem.rename(temporary, file);
    const saved: SettingsResult<undefined> = { isOk: true, value: undefined };

    return saved;
  } catch (error) {
    await fileSystem.rm(temporary, { force: true }).catch(() => undefined);
    const failure = describeWriteFailure(error);
    const failed: SettingsResult<undefined> = {
      isOk: false,
      error: {
        file,
        reason: `the file cannot be written (${failure.code ?? "unknown error"}${failure.detail === undefined ? "" : `: ${failure.detail}`})`,
        fix: "check the directory and its permissions",
      },
    };

    return failed;
  }
}

// why: secrets.enc is already encrypted, so an ACL tool that fails must not lock the proxy out of its own token; plaintext files still fail closed
async function restrictOrTolerate(file: string, access: FileAccess): Promise<void> {
  try {
    await restrictToOwner(file, process.platform);
  } catch (error) {
    if (access !== "encrypted") {
      throw error;
    }
  }
}

// why: Windows ignores the POSIX mode, so icacls drops the inherited entries and grants the current user's SID alone; a bare name can resolve to another account
async function restrictToOwner(file: string, platform: NodeJS.Platform): Promise<void> {
  if (platform !== "win32") {
    await fileSystem.chmod(file, OWNER_ONLY_MODE);
    return;
  }

  currentUserSid ??= readCurrentUserSid();
  const sid = await currentUserSid;

  await runFile(
    path.join(SYSTEM_FOLDER, "icacls.exe"),
    [file, "/inheritance:r", "/grant:r", `*${sid}:F`],
    {
      windowsHide: true,
    },
  );
}

async function readCurrentUserSid(): Promise<string> {
  const listed = await runFile(
    path.join(SYSTEM_FOLDER, "whoami.exe"),
    ["/user", "/fo", "csv", "/nh"],
    { windowsHide: true },
  );
  const sid = SID_PATTERN.exec(listed.stdout)?.[1];

  if (sid === undefined) {
    currentUserSid = undefined;
    throw new Error("whoami did not print the current user's SID");
  }

  return sid;
}

function describeWriteFailure(error: unknown): WriteFailure {
  const failed = error as NodeJS.ErrnoException & { stderr?: string; stdout?: string };
  const toolText = `${failed.stderr ?? ""}${failed.stdout ?? ""}`.trim();
  const failure: WriteFailure = {
    code: typeof failed.code === "string" ? failed.code : undefined,
    detail: toolText === "" ? undefined : toolText.split(/\r?\n/)[0],
  };

  return failure;
}

export type { FileAccess };
export { restrictToOwner, writeAtomic };
