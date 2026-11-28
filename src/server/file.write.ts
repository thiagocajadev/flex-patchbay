import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fileSystem from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { SettingsResult } from "./settings.contract.ts";

type FileAccess = "private" | "encrypted" | "inherited";

type WriteFailure = { code: string | undefined; detail: string | undefined };

type UserSids = { user: string; logon: string | undefined };

const OWNER_ONLY_MODE = 0o600;
const SID_PATTERN = /"(S-1-[0-9-]+)"/;
const LOGON_SID_PATTERN = /S-1-5-5-[0-9-]+/;
// why: SYSTEM and Administrators are the entries a process's default access list grants besides the user and its logon session
const DEFAULT_ENTRY_SIDS = ["S-1-5-18", "S-1-5-32-544"];
const runFile = promisify(execFile);
// why: a Git or MSYS shell puts its own whoami first on PATH, so the Windows tools are called by their System32 path
const SYSTEM_FOLDER = path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
let currentUserSids: Promise<UserSids> | undefined;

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

// why: Windows ignores the POSIX mode, so icacls drops the inherited entries and grants the current user's SID alone; a bare name can resolve to another account. In a folder that passes no entries down, a new file carries the process's default entries as explicit ones, which /inheritance:r keeps, so /remove:g drops them
async function restrictToOwner(file: string, platform: NodeJS.Platform): Promise<void> {
  if (platform !== "win32") {
    await fileSystem.chmod(file, OWNER_ONLY_MODE);
    return;
  }

  // why: a whoami that fails once must not leave a rejected lookup cached for the life of the process
  currentUserSids ??= readCurrentUserSids().catch((error: unknown) => {
    currentUserSids = undefined;
    throw error;
  });
  const sids = await currentUserSids;
  const others = [...DEFAULT_ENTRY_SIDS, sids.logon]
    .filter((sid): sid is string => sid !== undefined && sid !== sids.user)
    .map((sid) => `*${sid}`);

  await runFile(
    path.win32.join(SYSTEM_FOLDER, "icacls.exe"),
    [file, "/inheritance:r", "/grant:r", `*${sids.user}:F`, "/remove:g", ...others],
    {
      windowsHide: true,
    },
  );
}

async function readCurrentUserSids(): Promise<UserSids> {
  const whoami = path.win32.join(SYSTEM_FOLDER, "whoami.exe");
  const listed = await runFile(whoami, ["/user", "/fo", "csv", "/nh"], { windowsHide: true });
  const user = SID_PATTERN.exec(listed.stdout)?.[1];

  if (user === undefined) {
    throw new Error("whoami did not print the current user's SID");
  }

  const logon = await readLogonSid(whoami);
  const sids: UserSids = { user, logon };

  return sids;
}

// why: the logon session's entry only reads, so a host where /logonid fails still writes the file for its owner, minus that one removal
async function readLogonSid(whoami: string): Promise<string | undefined> {
  try {
    const session = await runFile(whoami, ["/logonid"], { windowsHide: true });
    const logon = LOGON_SID_PATTERN.exec(session.stdout)?.[0];

    return logon;
  } catch {
    return undefined;
  }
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
