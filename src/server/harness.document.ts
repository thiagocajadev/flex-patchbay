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
  type HarnessRecord,
  joinPath,
  type ListWrite,
  readFileText,
  readShape,
  removeHarnessFile,
  restoreManagedValues,
  type TextShape,
  type ValueDocument,
  writeHarnessFile,
} from "./harness.files.ts";
import { type RecordPlace, readRecord, saveRecord } from "./harness.memory.ts";
import type { SecretVault } from "./secret.vault.ts";
import type { SettingsResult } from "./settings.contract.ts";

type ParsedDocument = { values: ValueDocument; serialize: () => string; isBlank: () => boolean };

type ParseResult = { isOk: true; value: ParsedDocument } | { isOk: false; reason: string };

type LoadedDocument = { document: ParsedDocument; shape: TextShape; existed: boolean };

type WriteBase = { values: ValueDocument; record: HarnessRecord | undefined };

type RecordedDocument = { loaded: LoadedDocument; record: HarnessRecord | undefined };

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
  defaultFile: string;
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
  // why: a harness may store the model with a prefix of its own, which the card must not show or write twice
  modelFrom?: (stored: string) => string | undefined;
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
    storage: "file",
    detail: undefined,
  };
  const loaded = await loadDocument(spec);

  if (!loaded.isOk) {
    const unreadable: HarnessView = { ...base, state: "unreadable", detail: loaded.error.reason };

    return unreadable;
  }

  const remembered = await readRecord(placeOf(spec));
  const record = remembered.isOk ? remembered.value : undefined;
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
    model:
      isConnected && model.isSet && typeof model.value === "string"
        ? readModel(spec, model.value)
        : undefined,
  };

  return view;
}

function readModel(spec: DocumentHarness, stored: string): string | undefined {
  const model = spec.modelFrom === undefined ? stored : spec.modelFrom(stored);

  return model;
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

  const prepared = await loadWithRecord(spec);

  if (!prepared.isOk) {
    return prepared;
  }

  const { loaded, record } = prepared.value;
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

  const saved = await saveRecord(placeOf(spec), remembered);

  return saved;
}

async function disconnectDocument(
  spec: DocumentHarness,
  address: string,
): Promise<SettingsResult<undefined>> {
  const prepared = await loadWithRecord(spec);

  if (!prepared.isOk) {
    return prepared;
  }

  const { loaded, record } = prepared.value;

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

  const saved = await saveRecord(placeOf(spec), undefined);

  return saved;
}

async function loadWithRecord(spec: DocumentHarness): Promise<SettingsResult<RecordedDocument>> {
  const remembered = await readRecord(placeOf(spec));

  if (!remembered.isOk) {
    return remembered;
  }

  const loaded = await loadDocument(spec);

  if (!loaded.isOk) {
    return loaded;
  }

  const prepared: SettingsResult<RecordedDocument> = {
    isOk: true,
    value: { loaded: loaded.value, record: remembered.value },
  };

  return prepared;
}

function placeOf(spec: DocumentHarness): RecordPlace {
  const place: RecordPlace = {
    id: spec.id,
    file: spec.file,
    defaultFile: spec.defaultFile,
    settingsDirectory: spec.settingsDirectory,
    vault: spec.vault,
  };

  return place;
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
