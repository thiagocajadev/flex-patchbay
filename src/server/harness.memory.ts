import fileSystem from "node:fs/promises";
import path from "node:path";
import type { HarnessId } from "./harness.contract.ts";
import { failFile, type HarnessRecord, readFileText } from "./harness.files.ts";
import { isRecord } from "./inbound.contract.ts";
import type { SecretVault } from "./secret.vault.ts";
import type { SettingsResult } from "./settings.contract.ts";

type LegacyMemory = Partial<Record<HarnessId, HarnessRecord>>;

type FileMemory = Partial<Record<HarnessId, Record<string, HarnessRecord>>>;

type MemoryPlace = { settingsDirectory: string; vault: SecretVault };

// why: a harness file moves with HERMES_HOME, CODEX_HOME or CLAUDE_CONFIG_DIR, so a record names the file it was taken from
type RecordPlace = MemoryPlace & { id: HarnessId; file: string; defaultFile: string };

type StoredMemory = { files: FileMemory; legacy: LegacyMemory };

const LEGACY_FILE = "harnesses.json";

// why: a record from before 0.12.0 names no file, and the file a harness reads without an override is the only one it can have come from
async function readRecord(place: RecordPlace): Promise<SettingsResult<HarnessRecord | undefined>> {
  const stored = await readStoredMemory(place);

  if (!stored.isOk) {
    return stored;
  }

  const fileKey = keyFile(place.file);
  const own = stored.value.files[place.id]?.[fileKey];
  const isDefaultFile = fileKey === keyFile(place.defaultFile);
  const adopted = isDefaultFile ? stored.value.legacy[place.id] : undefined;
  const found: SettingsResult<HarnessRecord | undefined> = { isOk: true, value: own ?? adopted };

  return found;
}

// why: two harnesses, or two files of one harness, each change only their own record inside the vault's serialized change, so none erases another's originals
async function saveRecord(
  place: RecordPlace,
  record: HarnessRecord | undefined,
): Promise<SettingsResult<undefined>> {
  const legacyFile = await readLegacyFile(place.settingsDirectory);

  if (!legacyFile.isOk) {
    return legacyFile;
  }

  const fileKey = keyFile(place.file);
  const isDefaultFile = fileKey === keyFile(place.defaultFile);
  const saved = await place.vault.change((contents) => {
    const legacy = (contents.harnesses as LegacyMemory | undefined) ?? legacyFile.value;
    const files = (contents.harnessFiles as FileMemory | undefined) ?? {};
    const { [fileKey]: _replaced, ...otherFiles } = files[place.id] ?? {};
    const ownFiles = record === undefined ? otherFiles : { ...otherFiles, [fileKey]: record };
    const { [place.id]: _adopted, ...otherLegacy } = legacy;
    const harnesses = isDefaultFile ? otherLegacy : legacy;
    const changed = { ...contents, harnesses, harnessFiles: { ...files, [place.id]: ownFiles } };

    return changed;
  });

  if (saved.isOk) {
    await fileSystem
      .rm(path.join(place.settingsDirectory, LEGACY_FILE), { force: true })
      .catch(() => undefined);
  }

  return saved;
}

// why: an unreadable memory must stop Connect and Disconnect; treating it as empty would record the proxy's own values as the user's originals
// why: the record can hold another gateway's token, so it lives in the vault; a harnesses.json from before Epic 6 is read until the next save moves it
async function readStoredMemory(place: MemoryPlace): Promise<SettingsResult<StoredMemory>> {
  const sealed = await place.vault.read();

  if (!sealed.isOk) {
    return sealed;
  }

  const files = (sealed.value.harnessFiles as FileMemory | undefined) ?? {};

  if (sealed.value.harnesses !== undefined) {
    const remembered: SettingsResult<StoredMemory> = {
      isOk: true,
      value: { files, legacy: sealed.value.harnesses as LegacyMemory },
    };

    return remembered;
  }

  const legacyFile = await readLegacyFile(place.settingsDirectory);
  const stored: SettingsResult<StoredMemory> = legacyFile.isOk
    ? { isOk: true, value: { files, legacy: legacyFile.value } }
    : legacyFile;

  return stored;
}

async function readLegacyFile(settingsDirectory: string): Promise<SettingsResult<LegacyMemory>> {
  const file = path.join(settingsDirectory, LEGACY_FILE);
  const read = await readFileText(file);

  if (!read.isOk) {
    return read;
  }

  if (read.value.isMissing) {
    const empty: SettingsResult<LegacyMemory> = { isOk: true, value: {} };

    return empty;
  }

  const unreadable = failFile(
    file,
    "the record of the values from before Connect is damaged",
    "check the harness files by hand, then delete harnesses.json",
  );

  try {
    const parsed: unknown = JSON.parse(read.value.text);
    const memory: SettingsResult<LegacyMemory> = isRecord(parsed)
      ? { isOk: true, value: parsed as LegacyMemory }
      : unreadable;

    return memory;
  } catch {
    return unreadable;
  }
}

// why: Windows paths ignore case, so C:\Users and c:\users name one file and one record
function keyFile(file: string): string {
  const resolved = path.resolve(file);
  const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;

  return key;
}

export type { RecordPlace };
export { readRecord, saveRecord };
