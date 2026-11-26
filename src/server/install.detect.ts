import fileSystem from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CommandRunner } from "./autostart.contract.ts";

type InstallKind = "global" | "elsewhere";

const PACKAGE_NAME = "flex-patchbay";
const NPM_ROOT_COMMAND = "npm root -g";
const PACKAGE_ROOT = fileURLToPath(new URL("../../", import.meta.url));

// why: the npx cache can be cleared at any time, so autostart points only at a global install (SPEC 2A); real paths make `npm link` count as global
async function detectInstall(
  runner: CommandRunner,
  packageRoot: string = PACKAGE_ROOT,
): Promise<InstallKind> {
  try {
    // why: npm is a .cmd shim on Windows, which Node starts only through a shell; a fixed command line with no arguments keeps the shell from concatenating anything
    const listed = await runner(NPM_ROOT_COMMAND, [], { shell: true });
    const globalRoot = listed.stdout.trim();
    const installed = await fileSystem.realpath(path.join(globalRoot, PACKAGE_NAME));
    const running = await fileSystem.realpath(packageRoot);
    const kind: InstallKind = samePath(installed, running) ? "global" : "elsewhere";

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
