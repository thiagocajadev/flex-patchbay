import fileSystem from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./file.write.ts";
import type { HarnessId } from "./harness.contract.ts";
import { isRecord } from "./inbound.contract.ts";
import type { SecretVault } from "./secret.vault.ts";
import type { SettingsResult } from "./settings.contract.ts";

type FileText = { isMissing: true } | { isMissing: false; text: string };

type TextShape = { hasByteOrderMark: boolean; isCrlf: boolean };

type ShapedText = { shape: TextShape; text: string };

// why: source is the value's exact text in the file, where the format keeps one (YAML), so Disconnect puts back the same bytes and not only the same value
type PreviousValue = { isSet: false } | { isSet: true; value: unknown; source?: string };

type ManagedValue = { previous: PreviousValue; written: unknown };

type HarnessRecord = {
  fileExisted: boolean;
  createdContainers: string[];
  values: Record<string, ManagedValue>;
};

type HarnessMemory = Partial<Record<HarnessId, HarnessRecord>>;

type ValueDocument = {
  read: (keyPath: readonly string[]) => PreviousValue;
  write: (keyPath: readonly string[], value: unknown, source?: string) => void;
  erase: (keyPath: readonly string[]) => void;
  isEmptyContainer: (keyPath: readonly string[]) => boolean;
};

const BACKUP_SUFFIX = ".flex-patchbay.bak";
const MEMORY_FILE = "harnesses.json";
// why: harness keys are plain names that never contain "/", so a joined path splits back the same way
const PATH_SEPARATOR = "/";
const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);
const CRLF = "\r\n";
const PERMISSION_BITS = 0o777;

async function readFileText(file: string): Promise<SettingsResult<FileText>> {
  try {
    const text = await fileSystem.readFile(file, "utf8");
    const found: SettingsResult<FileText> = { isOk: true, value: { isMissing: false, text } };

    return found;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;

    if (code === "ENOENT") {
      const missing: SettingsResult<FileText> = { isOk: true, value: { isMissing: true } };

      return missing;
    }

    const failed = failFile(
      file,
      `the file cannot be read (${code ?? "unknown error"})`,
      "check its permissions",
    );

    return failed;
  }
}

// why: an edited file keeps its byte order mark and line endings, so a Windows editor sees the file it saved
function readShape(text: string): ShapedText {
  const hasByteOrderMark = text.startsWith(BYTE_ORDER_MARK);
  const withoutMark = hasByteOrderMark ? text.slice(1) : text;
  const shaped: ShapedText = {
    shape: { hasByteOrderMark, isCrlf: withoutMark.includes(CRLF) },
    text: withoutMark.replaceAll(CRLF, "\n"),
  };

  return shaped;
}

function applyShape(text: string, shape: TextShape): string {
  const withEndings = shape.isCrlf ? text.replaceAll("\n", CRLF) : text;
  const shaped = shape.hasByteOrderMark ? `${BYTE_ORDER_MARK}${withEndings}` : withEndings;

  return shaped;
}

// why: the copy beside the file is the user's way back, so it is written once, before the first change, and never replaced
async function writeHarnessFile(
  file: string,
  text: string,
  isFirstChange: boolean,
): Promise<SettingsResult<undefined>> {
  try {
    await fileSystem.mkdir(path.dirname(file), { recursive: true });

    const existing = await fileSystem.stat(file).catch(() => undefined);
    const target = existing === undefined ? file : await fileSystem.realpath(file);
    const backup = `${file}${BACKUP_SUFFIX}`;
    const hasBackup = await fileSystem.stat(backup).then(
      () => true,
      () => false,
    );

    if (isFirstChange && existing !== undefined && !hasBackup) {
      await fileSystem.copyFile(target, backup);
    }

    const written = await writeAtomic(target, text);

    if (written.isOk && existing !== undefined && process.platform !== "win32") {
      await fileSystem.chmod(target, existing.mode & PERMISSION_BITS);
    }

    return written;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const failed = failFile(
      file,
      `the file cannot be written (${code ?? "unknown error"})`,
      "check the folder permissions",
    );

    return failed;
  }
}

async function removeHarnessFile(file: string): Promise<SettingsResult<undefined>> {
  try {
    await fileSystem.rm(file, { force: true });
    const removed: SettingsResult<undefined> = { isOk: true, value: undefined };

    return removed;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const failed = failFile(
      file,
      `the file cannot be removed (${code ?? "unknown error"})`,
      "close the program that holds it, then try again",
    );

    return failed;
  }
}

// why: an unreadable memory must stop Connect and Disconnect; treating it as empty would record the proxy's own values as the user's originals
// why: the record can hold another gateway's token, so it lives in the vault; a harnesses.json from before Epic 6 is read until the next save moves it
async function readMemory(
  settingsDirectory: string,
  vault: SecretVault,
): Promise<SettingsResult<HarnessMemory>> {
  const sealed = await vault.read();

  if (!sealed.isOk) {
    return sealed;
  }

  if (sealed.value.harnesses !== undefined) {
    const remembered: SettingsResult<HarnessMemory> = {
      isOk: true,
      value: sealed.value.harnesses as HarnessMemory,
    };

    return remembered;
  }

  const legacy = await readLegacyMemory(path.join(settingsDirectory, MEMORY_FILE));

  return legacy;
}

async function readLegacyMemory(file: string): Promise<SettingsResult<HarnessMemory>> {
  const read = await readFileText(file);

  if (!read.isOk) {
    return read;
  }

  if (read.value.isMissing) {
    const empty: SettingsResult<HarnessMemory> = { isOk: true, value: {} };

    return empty;
  }

  const unreadable = failFile(
    file,
    "the record of the values from before Connect is damaged",
    "check the harness files by hand, then delete harnesses.json",
  );

  try {
    const parsed: unknown = JSON.parse(read.value.text);
    const memory: SettingsResult<HarnessMemory> = isRecord(parsed)
      ? { isOk: true, value: parsed as HarnessMemory }
      : unreadable;

    return memory;
  } catch {
    return unreadable;
  }
}

// why: two harnesses connected at once each change only their own record inside the vault's serialized change, so neither erases the other's originals
async function saveMemory(
  place: { settingsDirectory: string; vault: SecretVault },
  id: HarnessId,
  record: HarnessRecord | undefined,
): Promise<SettingsResult<undefined>> {
  const legacy = await readMemory(place.settingsDirectory, place.vault);

  if (!legacy.isOk) {
    return legacy;
  }

  const saved = await place.vault.change((contents) => {
    const current = (contents.harnesses as HarnessMemory | undefined) ?? legacy.value;
    const { [id]: _replaced, ...others } = current;
    const harnesses: HarnessMemory = record === undefined ? others : { ...others, [id]: record };
    const changed = { ...contents, harnesses };

    return changed;
  });

  if (saved.isOk) {
    await fileSystem
      .rm(path.join(place.settingsDirectory, MEMORY_FILE), { force: true })
      .catch(() => undefined);
  }

  return saved;
}

// why: Disconnect restores what existed before the first Connect, so a value's original is recorded only the first time it is written
function applyManagedValues(
  document: ValueDocument,
  record: HarnessRecord | undefined,
  writes: ReadonlyMap<string, unknown>,
  fileExisted: boolean,
): HarnessRecord {
  const next: HarnessRecord = {
    fileExisted: record?.fileExisted ?? fileExisted,
    createdContainers: [...(record?.createdContainers ?? [])],
    values: {},
  };

  for (const [joined, managed] of Object.entries(record?.values ?? {})) {
    if (!writes.has(joined)) {
      restoreIfUnchanged(document, joined, managed);
    }
  }

  for (const [joined, value] of writes) {
    const keyPath = splitPath(joined);
    const known = record?.values[joined];

    if (known === undefined) {
      next.createdContainers.push(
        ...listMissingContainers(document, keyPath, next.createdContainers),
      );
    }

    next.values[joined] = { previous: known?.previous ?? document.read(keyPath), written: value };
    document.write(keyPath, value);
  }

  return next;
}

function listMissingContainers(
  document: ValueDocument,
  keyPath: readonly string[],
  known: readonly string[],
): string[] {
  const missing = keyPath
    .slice(0, -1)
    .map((_, depth) => keyPath.slice(0, depth + 1))
    .filter((container) => !document.read(container).isSet)
    .map(joinPath)
    .filter((joined) => !known.includes(joined));

  return missing;
}

function restoreManagedValues(document: ValueDocument, record: HarnessRecord): void {
  for (const [joined, managed] of Object.entries(record.values)) {
    restoreIfUnchanged(document, joined, managed);
  }

  const deepestFirst = [...record.createdContainers].sort(
    (first, second) => splitPath(second).length - splitPath(first).length,
  );

  for (const joined of deepestFirst) {
    if (document.isEmptyContainer(splitPath(joined))) {
      document.erase(splitPath(joined));
    }
  }
}

// why: a value the user changed by hand after Connect is theirs now, so Disconnect leaves it alone
function restoreIfUnchanged(document: ValueDocument, joined: string, managed: ManagedValue): void {
  const keyPath = splitPath(joined);
  const current = document.read(keyPath);
  const isStillOurs =
    current.isSet && JSON.stringify(current.value) === JSON.stringify(managed.written);

  if (!isStillOurs) {
    return;
  }

  if (managed.previous.isSet) {
    document.write(keyPath, managed.previous.value, managed.previous.source);
    return;
  }

  document.erase(keyPath);
}

function joinPath(keyPath: readonly string[]): string {
  const joined = keyPath.join(PATH_SEPARATOR);

  return joined;
}

function splitPath(joined: string): string[] {
  const keyPath = joined.split(PATH_SEPARATOR);

  return keyPath;
}

function failFile(file: string, reason: string, fix: string): SettingsResult<never> {
  const failed: SettingsResult<never> = { isOk: false, error: { file, reason, fix } };

  return failed;
}

export type {
  FileText,
  HarnessMemory,
  HarnessRecord,
  ManagedValue,
  PreviousValue,
  ShapedText,
  TextShape,
  ValueDocument,
};
export {
  applyManagedValues,
  applyShape,
  BACKUP_SUFFIX,
  failFile,
  joinPath,
  readFileText,
  readMemory,
  readShape,
  removeHarnessFile,
  restoreManagedValues,
  saveMemory,
  writeHarnessFile,
};
