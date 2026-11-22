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

export type { MemoryKeychain };
export { createBrokenKeychain, createMemoryKeychain };
