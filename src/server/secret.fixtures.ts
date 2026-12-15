import type { CredentialCheck, CredentialStore } from "./secret.credentials.ts";
import type { Keychain } from "./secret.keychain.ts";

type MemoryKeychain = Keychain & { entries: Map<string, string> };

function createMemoryKeychain(): MemoryKeychain {
  const entries = new Map<string, string>();
  const keychain: MemoryKeychain = {
    entries,
    read: (account) => entries.get(account),
    write: (account, secret) => {
      entries.set(account, secret);
    },
  };

  return keychain;
}

function createBrokenKeychain(): Keychain {
  const broken: Keychain = {
    read: () => {
      throw new Error("no secret service");
    },
    write: () => {
      throw new Error("no secret service");
    },
  };

  return broken;
}

// why: entries hold UTF-8 bytes as the system store writes them, and changes counts every write and removal, so a test can prove a check never changes the store
type MemoryCredentialStore = CredentialStore & {
  entries: Map<string, Uint8Array>;
  changes: { count: number };
};

function createMemoryCredentialStore(): MemoryCredentialStore {
  const entries = new Map<string, Uint8Array>();
  const changes = { count: 0 };
  const store: MemoryCredentialStore = {
    entries,
    changes,
    check: async (target, secret) => {
      const stored = entries.get(target);
      const expected = Buffer.from(secret, "utf8");
      const answer: CredentialCheck =
        stored === undefined ? "absent" : expected.equals(stored) ? "match" : "differs";

      return answer;
    },
    write: async (target, secret) => {
      changes.count += 1;
      entries.set(target, new Uint8Array(Buffer.from(secret, "utf8")));
    },
    remove: async (target) => {
      changes.count += 1;

      return entries.delete(target);
    },
  };

  return store;
}

function createBrokenCredentialStore(): CredentialStore {
  const fail = async (): Promise<never> => {
    throw new Error("Credential Manager is locked");
  };
  const broken: CredentialStore = { check: fail, write: fail, remove: fail };

  return broken;
}

export type { MemoryCredentialStore, MemoryKeychain };
export {
  createBrokenCredentialStore,
  createBrokenKeychain,
  createMemoryCredentialStore,
  createMemoryKeychain,
};
