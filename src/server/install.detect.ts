import fileSystem from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CommandRunner } from "./autostart.contract.ts";

// why: "linked" is a global entry that is an `npm link` to a checkout; it stays put like a global install, but npm must never replace it with a published version
type InstallKind = "global" | "linked" | "elsewhere";

const PACKAGE_NAME = "flex-patchbay";
const NPM_ROOT_COMMAND = "npm root -g";
const PACKAGE_ROOT = fileURLToPath(new URL("../../", import.meta.url));

// why: the npx cache can be cleared at any time, so autostart points only at a global install (SPEC 2A); real paths find this folder behind an `npm link`, which a symlink or junction marks
async function detectInstall(
  runner: CommandRunner,
  packageRoot: string = PACKAGE_ROOT,
): Promise<InstallKind> {
  try {
    // why: npm is a .cmd shim on Windows, which Node starts only through a shell; a fixed command line with no arguments keeps the shell from concatenating anything
    const listed = await runner(NPM_ROOT_COMMAND, [], { shell: true });
    const globalEntry = path.join(listed.stdout.trim(), PACKAGE_NAME);
    const installed = await fileSystem.realpath(globalEntry);
    const running = await fileSystem.realpath(packageRoot);

    if (!samePath(installed, running)) {
      return "elsewhere";
    }

    const entry = await fileSystem.lstat(globalEntry);
    const kind: InstallKind = entry.isSymbolicLink() ? "linked" : "global";

    return kind;
  } catch {
    return "elsewhere";
  }
}

// why: Windows paths compare without case, and a trailing separator must not tell two equal folders apart
function samePath(left: string, right: string): boolean {
  const isWindows = process.platform === "win32";
  const [leftPath, rightPath] = [path.resolve(left), path.resolve(right)];
  const isSame = isWindows
    ? leftPath.toLowerCase() === rightPath.toLowerCase()
    : leftPath === rightPath;

  return isSame;
}

export type { InstallKind };
export { detectInstall, PACKAGE_ROOT };
