import type {
  HarnessConnector,
  HarnessFile,
  HarnessId,
  HarnessRequest,
  HarnessTarget,
  HarnessView,
} from "./harness.contract.ts";
import {
  applyManagedValues,
  applyShape,
  failFile,
  type HarnessMemory,
  type HarnessRecord,
  joinPath,
  type ListWrite,
  readFileText,
  readMemory,
  readShape,
  removeHarnessFile,
  restoreManagedValues,
  saveMemory,
  type TextShape,
  type ValueDocument,
  writeHarnessFile,
} from "./harness.files.ts";
import type { SecretVault } from "./secret.vault.ts";
import type { SettingsResult } from "./settings.contract.ts";

type ParsedDocument = { values: ValueDocument; serialize: () => string; isBlank: () => boolean };

type ParseResult = { isOk: true; value: ParsedDocument } | { isOk: false; reason: string };

type LoadedDocument = { document: ParsedDocument; shape: TextShape; existed: boolean };

type WriteBase = { values: ValueDocument; record: HarnessRecord | undefined };

type DocumentState = {
  isConnected: boolean;
  hasToken: boolean;
  hasRecord: boolean;
  isOutdated: boolean;
};

type DocumentHarness = {
  id: HarnessId;
  name: string;
  needsModel: boolean;
  file: string;
  settingsDirectory: string;
  vault: SecretVault;
  parse: (text: string | undefined) => ParseResult;
  writesFor: (request: HarnessRequest) => ReadonlyArray<readonly [readonly string[], unknown]>;
  listsFor?: (request: HarnessRequest) => readonly ListWrite[];
  isOutdated?: (base: WriteBase, target: HarnessTarget) => boolean;
  previewText: (request: HarnessRequest) => string;
  addressPath: readonly string[];
  modelPath: readonly string[];
  tokenPath: readonly string[];
  addressFor: (address: string) => string;
};

const PLAIN_SHAPE: TextShape = { hasByteOrderMark: false, isCrlf: false };

function createDocumentConnector(spec: DocumentHarness): HarnessConnector {
  const connector: HarnessConnector = {
    id: spec.id,
    name: spec.name,
    needsModel: spec.needsModel,
    inspect: (target) => inspectDocument(spec, target),
    preview: (request) => previewDocument(spec, request),
    connect: (request) => connectDocument(spec, request),
    disconnect: (address) => disconnectDocument(spec, address),
  };

  return connector;
}

async function inspectDocument(spec: DocumentHarness, target: HarnessTarget): Promise<HarnessView> {
  const base: HarnessView = {
    id: spec.id,
    name: spec.name,
    files: [spec.file],
    state: "not-connected",
    model: undefined,
    needsModel: spec.needsModel,
    runHint: undefined,
    detail: undefined,
  };
  const loaded = await loadDocument(spec);

  if (!loaded.isOk) {
    const unreadable: HarnessView = { ...base, state: "unreadable", detail: loaded.error.reason };

    return unreadable;
  }

  const memory = await readMemory(spec.settingsDirectory, spec.vault);
  const record = memory.isOk ? memory.value[spec.id] : undefined;
  const values = loaded.value.document.values;
  const current = values.read(spec.addressPath);
  const model = values.read(spec.modelPath);
  const token = values.read(spec.tokenPath);
  const isConnected = current.isSet && current.value === spec.addressFor(target.address);
  const hasToken = token.isSet && token.value === target.token;
  const isOutdated =
    isConnected && hasToken && (spec.isOutdated?.({ values, record }, target) ?? false);
  const view: HarnessView = {
    ...base,
    state: describeDocumentState({
      isConnected,
      hasToken,
      hasRecord: record !== undefined,
      isOutdated,
    }),
    model: isConnected && model.isSet && typeof model.value === "string" ? model.value : undefined,
  };

  return view;
}

// why: a file Connect wrote before Epic 6 points here with the old placeholder, which the access guard now refuses; one written for older routes or by an older Connect needs Apply again
function describeDocumentState(document: DocumentState): HarnessView["state"] {
  const { isConnected, hasToken, hasRecord, isOutdated } = document;
  const connectedState: HarnessView["state"] = isOutdated ? "outdated-setup" : "connected";
  const state: HarnessView["state"] = isConnected
    ? hasToken
      ? connectedState
      : "outdated-token"
    : hasRecord
      ? "other-address"
      : "not-connected";

  return state;
}

function previewDocument(spec: DocumentHarness, request: HarnessRequest): HarnessFile[] {
  const files: HarnessFile[] = [{ file: spec.file, text: spec.previewText(request) }];

  return files;
}

async function connectDocument(
  spec: DocumentHarness,
  request: HarnessRequest,
): Promise<SettingsResult<undefined>> {
  if (spec.needsModel && (request.model === undefined || request.model.trim() === "")) {
    const needsModel = failFile(
      spec.file,
      "a model name is required",
      "choose a model that matches a route",
    );

    return needsModel;
  }

  const prepared = await loadWithMemory(spec);

  if (!prepared.isOk) {
    return prepared;
  }

  const { loaded, memory } = prepared.value;
  const record = memory[spec.id];
  const writes = new Map(
    spec.writesFor(request).map(([keyPath, value]) => [joinPath(keyPath), value]),
  );
  const remembered = applyManagedValues({
    document: loaded.document.values,
    record,
    writes,
    lists: spec.listsFor?.(request) ?? [],
    fileExisted: loaded.existed,
  });
  const written = await writeHarnessFile(
    spec.file,
    applyShape(loaded.document.serialize(), loaded.shape),
    record === undefined,
  );

  if (!written.isOk) {
    return written;
  }

  const saved = await saveMemory(spec, spec.id, remembered);

  return saved;
}

async function disconnectDocument(
  spec: DocumentHarness,
  address: string,
): Promise<SettingsResult<undefined>> {
  const prepared = await loadWithMemory(spec);

  if (!prepared.isOk) {
    return prepared;
  }

  const { loaded, memory } = prepared.value;
  const record = memory[spec.id];

  if (record === undefined) {
    const current = loaded.document.values.read(spec.addressPath);
    const isPointingHere = current.isSet && current.value === spec.addressFor(address);
    const answer: SettingsResult<undefined> = isPointingHere
      ? failFile(
          spec.file,
          "flex-patchbay has no record of the values from before Connect, so it cannot put them back",
          "remove the flex-patchbay values from the file by hand",
        )
      : { isOk: true, value: undefined };

    return answer;
  }

  restoreManagedValues(loaded.document.values, record);

  const changed =
    !record.fileExisted && loaded.document.isBlank()
      ? await removeHarnessFile(spec.file)
      : await writeHarnessFile(
          spec.file,
          applyShape(loaded.document.serialize(), loaded.shape),
          false,
        );

  if (!changed.isOk) {
    return changed;
  }

  const saved = await saveMemory(spec, spec.id, undefined);

  return saved;
}

async function loadWithMemory(
  spec: DocumentHarness,
): Promise<SettingsResult<{ loaded: LoadedDocument; memory: HarnessMemory }>> {
  const memory = await readMemory(spec.settingsDirectory, spec.vault);

  if (!memory.isOk) {
    return memory;
  }

  const loaded = await loadDocument(spec);

  if (!loaded.isOk) {
    return loaded;
  }

  const prepared: SettingsResult<{ loaded: LoadedDocument; memory: HarnessMemory }> = {
    isOk: true,
    value: { loaded: loaded.value, memory: memory.value },
  };

  return prepared;
}

async function loadDocument(spec: DocumentHarness): Promise<SettingsResult<LoadedDocument>> {
  const read = await readFileText(spec.file);

  if (!read.isOk) {
    return read;
  }

  const shaped = read.value.isMissing ? undefined : readShape(read.value.text);
  const parsed = spec.parse(shaped?.text);

  if (!parsed.isOk) {
    const failed = failFile(spec.file, parsed.reason, "fix the file by hand, then try again");

    return failed;
  }

  const loaded: SettingsResult<LoadedDocument> = {
    isOk: true,
    value: {
      document: parsed.value,
      shape: shaped?.shape ?? PLAIN_SHAPE,
      existed: !read.value.isMissing,
    },
  };

  return loaded;
}

export type { DocumentHarness, ParsedDocument, ParseResult, WriteBase };
export { createDocumentConnector };
