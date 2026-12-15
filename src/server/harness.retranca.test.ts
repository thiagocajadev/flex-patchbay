import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarnessApi, createHarnessConnectors } from "./harness.api.ts";
import type { HarnessPlace } from "./harness.contract.ts";
import { createHarnessRefresher } from "./harness.refresh.ts";
import {
  CREDENTIAL_TARGET,
  createRetrancaConnector,
  RETRANCA_ADDRESS,
} from "./harness.retranca.ts";
import type { CredentialStore } from "./secret.credentials.ts";
import {
  createBrokenCredentialStore,
  createMemoryCredentialStore,
  createMemoryKeychain,
} from "./secret.fixtures.ts";
import { createSecretVault } from "./secret.vault.ts";

const TOKEN = "retranca-test-access-token-0123456789";
const OLD_TOKEN = "retranca-old-access-token-9876543210";
const TARGET = { address: RETRANCA_ADDRESS, token: TOKEN, models: [] };
const REQUEST = { ...TARGET, model: undefined };

let root: string;

beforeEach(async () => {
  root = await fileSystem.mkdtemp(path.join(os.tmpdir(), "flex-patchbay-retranca-"));
});

afterEach(async () => {
  const target = await fileSystem.realpath(root);
  const allowed = await fileSystem.realpath(os.tmpdir());

  if (!target.startsWith(`${allowed}${path.sep}`)) {
    throw new Error("test cleanup escaped the temporary directory");
  }

  await fileSystem.rm(target, { recursive: true, force: true });
});

function placeFor(platform: NodeJS.Platform, credentialStore?: CredentialStore): HarnessPlace {
  const settingsDirectory = path.join(root, "settings");
  const place: HarnessPlace = {
    homeDirectory: path.join(root, "home"),
    settingsDirectory,
    vault: createSecretVault({ directory: settingsDirectory, keychain: createMemoryKeychain() }),
    platform,
    environment: {},
    credentialStore,
  };

  return place;
}

function encode(text: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);

  return bytes;
}

describe("Retranca harness", () => {
  it("writes the token as UTF-8 bytes under Retranca's target, then deletes it on Disconnect", async () => {
    const store = createMemoryCredentialStore();
    const connector = createRetrancaConnector(store);

    const before = await connector.inspect(TARGET);
    const connected = await connector.connect(REQUEST);
    const actualStored = store.entries.get(CREDENTIAL_TARGET);
    const afterConnect = await connector.inspect(TARGET);
    const disconnected = await connector.disconnect(RETRANCA_ADDRESS);
    const afterDisconnect = await connector.inspect(TARGET);

    const expectedStored = encode(TOKEN);

    expect(before.state).toBe("not-connected");
    expect(connected.isOk).toBe(true);
    expect(actualStored).toEqual(expectedStored);
    expect(afterConnect.state).toBe("connected");
    expect(afterConnect.storage).toBe("credential");
    expect(afterConnect.needsModel).toBe(false);
    expect(disconnected.isOk).toBe(true);
    expect(afterDisconnect.state).toBe("not-connected");
    expect(store.entries.has(CREDENTIAL_TARGET)).toBe(false);
  });

  it("disconnects cleanly when no credential exists", async () => {
    const connector = createRetrancaConnector(createMemoryCredentialStore());

    const actual = await connector.disconnect(RETRANCA_ADDRESS);

    expect(actual.isOk).toBe(true);
  });

  it("reports an old token, and the refresher replaces it but never creates an absent one", async () => {
    const stale = createMemoryCredentialStore();
    const absent = createMemoryCredentialStore();

    await stale.write(CREDENTIAL_TARGET, OLD_TOKEN);
    const staleView = await createRetrancaConnector(stale).inspect(TARGET);
    const refresher = createHarnessRefresher({
      connectors: [createRetrancaConnector(stale), createRetrancaConnector(absent)],
      readTarget: async () => TARGET,
    });
    const actualRefreshed = await refresher.refresh();
    const actualStale = stale.entries.get(CREDENTIAL_TARGET);

    const expectedRefreshed = ["retranca"];
    const expectedStale = encode(TOKEN);

    expect(staleView.state).toBe("outdated-token");
    expect(actualRefreshed).toEqual(expectedRefreshed);
    expect(actualStale).toEqual(expectedStale);
    expect(absent.entries.size).toBe(0);
  });

  it("never changes the store while it inspects, whatever the entry holds", async () => {
    const store = createMemoryCredentialStore();
    const connector = createRetrancaConnector(store);

    await connector.inspect(TARGET);
    await store.write(CREDENTIAL_TARGET, OLD_TOKEN);
    await connector.inspect(TARGET);
    await connector.inspect({ ...TARGET, address: "http://127.0.0.1:4199" });
    const actualStored = store.entries.get(CREDENTIAL_TARGET);

    const expectedChanges = 1;
    const expectedStored = encode(OLD_TOKEN);

    expect(store.changes.count).toBe(expectedChanges);
    expect(actualStored).toEqual(expectedStored);
  });

  it("refuses a proxy at another address, which neither writes nor deletes the entry", async () => {
    const store = createMemoryCredentialStore();
    const connector = createRetrancaConnector(store);
    const elsewhere = { ...TARGET, address: "http://127.0.0.1:4199" };

    await store.write(CREDENTIAL_TARGET, OLD_TOKEN);
    const view = await connector.inspect(elsewhere);
    const connected = await connector.connect({ ...elsewhere, model: undefined });
    const disconnected = await connector.disconnect(elsewhere.address);
    const actualStored = store.entries.get(CREDENTIAL_TARGET);

    const expectedStored = encode(OLD_TOKEN);

    expect(view.state).toBe("other-address");
    expect(connected.isOk).toBe(false);
    expect(disconnected.isOk).toBe(false);
    expect(actualStored).toEqual(expectedStored);
  });

  it("shows a store failure without the token, and the API answers 409 without it", async () => {
    const connector = createRetrancaConnector(createBrokenCredentialStore());
    const api = createHarnessApi({
      address: RETRANCA_ADDRESS,
      readToken: async () => ({ isOk: true as const, value: TOKEN }),
      readOfferedModels: async () => [],
      connectors: [connector],
    });

    const view = await connector.inspect(TARGET);
    const connected = await api.request("/api/harnesses/retranca/connect", { method: "POST" });
    const actualBody = await connected.text();
    const disconnected = await connector.disconnect(RETRANCA_ADDRESS);

    expect(view.state).toBe("unreadable");
    expect(view.detail).not.toContain(TOKEN);
    expect(connected.status).toBe(409);
    expect(actualBody).not.toContain(TOKEN);
    expect(disconnected.isOk).toBe(false);
  });

  it("previews the target with a masked token through the API", async () => {
    const api = createHarnessApi({
      address: RETRANCA_ADDRESS,
      readToken: async () => ({ isOk: true as const, value: TOKEN }),
      readOfferedModels: async () => [],
      connectors: [createRetrancaConnector(createMemoryCredentialStore())],
    });

    const previewed = await api.request("/api/harnesses/retranca/preview", { method: "POST" });
    const actualBody = await previewed.text();

    expect(previewed.status).toBe(200);
    expect(actualBody).toContain(CREDENTIAL_TARGET);
    expect(actualBody).not.toContain(TOKEN);
  });

  it("is listed only on Windows and only with a credential store", () => {
    const store = createMemoryCredentialStore();
    const idsOf = (place: HarnessPlace) =>
      createHarnessConnectors(place).map((connector) => connector.id);

    const actualWindows = idsOf(placeFor("win32", store));
    const actualWindowsWithoutStore = idsOf(placeFor("win32"));
    const actualLinux = idsOf(placeFor("linux", store));

    const expectedWindows = ["claude-code", "codex", "hermes", "opencode", "retranca"];
    const expectedOthers = ["claude-code", "codex", "hermes", "opencode"];

    expect(actualWindows).toEqual(expectedWindows);
    expect(actualWindowsWithoutStore).toEqual(expectedOthers);
    expect(actualLinux).toEqual(expectedOthers);
  });
});
