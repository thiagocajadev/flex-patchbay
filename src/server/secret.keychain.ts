import { Entry } from "@napi-rs/keyring";

type Keychain = {
  read: (account: string) => string | undefined;
  write: (account: string, secret: string) => void;
};

const KEYCHAIN_SERVICE = "flex-patchbay";

// why: the OS encrypts the entry under the user's login (Credential Manager, Keychain, Secret Service), so no passphrase is asked
function createSystemKeychain(): Keychain {
  const keychain: Keychain = {
    read: (account) => new Entry(KEYCHAIN_SERVICE, account).getPassword() ?? undefined,
    write: (account, secret) => {
      new Entry(KEYCHAIN_SERVICE, account).setPassword(secret);
    },
  };

  return keychain;
}

export type { Keychain };
export { createSystemKeychain, KEYCHAIN_SERVICE };
