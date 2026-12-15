import type {
  HarnessConnector,
  HarnessFile,
  HarnessRequest,
  HarnessState,
  HarnessTarget,
  HarnessView,
} from "./harness.contract.ts";
import { failFile } from "./harness.files.ts";
import type { CredentialCheck, CredentialStore } from "./secret.credentials.ts";
import type { SettingsResult } from "./settings.contract.ts";

type StoredCheck = { isOk: true; value: CredentialCheck } | { isOk: false };

// why: Retranca reads its Flex Patchbay token from the generic credential "{prefix}/{slug}" with prefix retranca and slug flex-patchbay-token, as UTF-8 bytes (retranca crates/platform-windows/src/credential_store.rs)
const CREDENTIAL_TARGET = "retranca/flex-patchbay-token";
const STORE_LABEL = `Windows Credential Manager: ${CREDENTIAL_TARGET}`;
// why: Retranca calls the proxy at this one address, so a token for a proxy elsewhere would never be used
const RETRANCA_ADDRESS = "http://127.0.0.1:4180";
const UNREADABLE_REASON = "the Windows Credential Manager cannot be read";
const CHECK_STATES: Readonly<Record<CredentialCheck, HarnessState>> = {
  absent: "not-connected",
  match: "connected",
  differs: "outdated-token",
};

function createRetrancaConnector(store: CredentialStore): HarnessConnector {
  const connector: HarnessConnector = {
    id: "retranca",
    name: "Retranca",
    needsModel: false,
    inspect: (target) => inspectRetranca(store, target),
    preview: (request) => previewRetranca(request),
    connect: (request) => connectRetranca(store, request),
    disconnect: (address) => disconnectRetranca(store, address),
  };

  return connector;
}

async function inspectRetranca(
  store: CredentialStore,
  target: HarnessTarget,
): Promise<HarnessView> {
  const base: HarnessView = {
    id: "retranca",
    name: "Retranca",
    files: [STORE_LABEL],
    state: "not-connected",
    model: undefined,
    needsModel: false,
    runHint: undefined,
    storage: "credential",
    detail: undefined,
  };

  if (target.address !== RETRANCA_ADDRESS) {
    const elsewhere: HarnessView = { ...base, state: "other-address" };

    return elsewhere;
  }

  const checked = await checkStoredToken(store, target.token);
  const view: HarnessView = checked.isOk
    ? { ...base, state: CHECK_STATES[checked.value] }
    : { ...base, state: "unreadable", detail: UNREADABLE_REASON };

  return view;
}

// why: the API hands this function a masked token, so the preview never carries the real one
function previewRetranca(request: HarnessRequest): HarnessFile[] {
  const text = [
    `Target: ${CREDENTIAL_TARGET}`,
    "Type: generic credential, UTF-8",
    `Secret: ${request.token}`,
  ].join("\n");
  const previews: HarnessFile[] = [{ file: STORE_LABEL, text }];

  return previews;
}

async function connectRetranca(
  store: CredentialStore,
  request: HarnessRequest,
): Promise<SettingsResult<undefined>> {
  if (request.address !== RETRANCA_ADDRESS) {
    return refuseElsewhere(request.address);
  }

  try {
    await store.write(CREDENTIAL_TARGET, request.token);
  } catch {
    const refused = failFile(
      STORE_LABEL,
      "the Windows Credential Manager refused the token",
      "check that this Windows account can save credentials, then connect again",
    );

    return refused;
  }

  const written: SettingsResult<undefined> = { isOk: true, value: undefined };

  return written;
}

// why: Retranca owns this entry and it only ever holds a Flex Patchbay token, so Disconnect deletes it instead of restoring an older value; a proxy elsewhere leaves alone the token of the one at 127.0.0.1:4180
async function disconnectRetranca(
  store: CredentialStore,
  address: string,
): Promise<SettingsResult<undefined>> {
  if (address !== RETRANCA_ADDRESS) {
    return refuseElsewhere(address);
  }

  try {
    await store.remove(CREDENTIAL_TARGET);
  } catch {
    const refused = failFile(
      STORE_LABEL,
      "the Windows Credential Manager refused to delete the token",
      "delete it in Credential Manager, Windows Credentials, then check again",
    );

    return refused;
  }

  const removed: SettingsResult<undefined> = { isOk: true, value: undefined };

  return removed;
}

function refuseElsewhere(address: string): SettingsResult<undefined> {
  const elsewhere = failFile(
    STORE_LABEL,
    `Retranca reaches the proxy only at ${RETRANCA_ADDRESS}, and this proxy listens at ${address}`,
    "start the proxy on port 4180, then try again",
  );

  return elsewhere;
}

// why: the store's own error text is dropped, so nothing it echoes reaches the page or a log
async function checkStoredToken(store: CredentialStore, token: string): Promise<StoredCheck> {
  try {
    const checked: StoredCheck = { isOk: true, value: await store.check(CREDENTIAL_TARGET, token) };

    return checked;
  } catch {
    const failed: StoredCheck = { isOk: false };

    return failed;
  }
}

export { CREDENTIAL_TARGET, createRetrancaConnector, RETRANCA_ADDRESS };
