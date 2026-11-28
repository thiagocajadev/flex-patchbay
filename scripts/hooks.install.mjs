// why: `npm install` runs this through `prepare`, so every checkout gets the pre-push check without a hook manager dependency; it never fails the install
import { execFileSync } from "node:child_process";
import fileSystem from "node:fs";
import path from "node:path";

const HOOKS_FOLDER = ".githooks";
const PRE_PUSH_FILE = path.join(HOOKS_FOLDER, "pre-push");
const EXECUTABLE_MODE = 0o755;

run();

function run() {
  const message = installHooks();
  console.log(message);
}

// why: a tarball or a copy without .git has no hooks to wire, and Linux and macOS skip a hook that is not executable
function installHooks() {
  const hasRepository = fileSystem.existsSync(".git") && fileSystem.existsSync(PRE_PUSH_FILE);

  if (!hasRepository) {
    const skipped = "hooks: no git checkout here, nothing to install";

    return skipped;
  }

  try {
    execFileSync("git", ["config", "core.hooksPath", HOOKS_FOLDER], { stdio: "ignore" });
    fileSystem.chmodSync(PRE_PUSH_FILE, EXECUTABLE_MODE);
  } catch (error) {
    const failed = `hooks: the pre-push check was not installed (${String(error)})`;

    return failed;
  }

  const installed = "hooks: pre-push runs `npm run check` before every push";

  return installed;
}
