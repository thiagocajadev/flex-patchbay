import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";

async function createScratchFolder(prefix: string): Promise<string> {
  const folder = await fileSystem.mkdtemp(path.join(os.tmpdir(), `flex-patchbay-${prefix}-`));

  return folder;
}

async function removeScratchFolder(folder: string): Promise<void> {
  const target = await fileSystem.realpath(folder);
  const allowed = await fileSystem.realpath(os.tmpdir());

  if (!target.startsWith(`${allowed}${path.sep}`)) {
    throw new Error("test cleanup escaped the temporary directory");
  }

  await fileSystem.rm(target, { recursive: true, force: true });
}

export { createScratchFolder, removeScratchFolder };
