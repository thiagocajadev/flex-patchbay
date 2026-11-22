import { randomBytes, timingSafeEqual } from "node:crypto";
import type { SecretVault } from "./secret.vault.ts";
import type { SettingsResult } from "./settings.contract.ts";

type TokenReader = () => Promise<SettingsResult<string>>;

const TOKEN_BYTES = 32;

// why: the token is created once and kept in the vault, so harness files written by Connect stay valid across restarts
function createTokenReader(vault: SecretVault): TokenReader {
  let pending: Promise<SettingsResult<string>> | undefined;
  const reader: TokenReader = () => {
    pending ??= ensureAccessToken(vault).then((result) => {
      if (!result.isOk) {
        pending = undefined;
      }

      return result;
    });

    return pending;
  };

  return reader;
}

async function ensureAccessToken(vault: SecretVault): Promise<SettingsResult<string>> {
  const contents = await vault.read();

  if (!contents.isOk) {
    return contents;
  }

  const stored = contents.value.accessToken;

  if (stored !== undefined && stored !== "") {
    const found: SettingsResult<string> = { isOk: true, value: stored };

    return found;
  }

  const created = randomBytes(TOKEN_BYTES).toString("base64url");
  const saved = await vault.change((current) => ({ ...current, accessToken: created }));
  const answer: SettingsResult<string> = saved.isOk ? { isOk: true, value: created } : saved;

  return answer;
}

function matchesToken(offered: string | undefined, token: string): boolean {
  if (offered === undefined) {
    return false;
  }

  const offeredBytes = Buffer.from(offered);
  const tokenBytes = Buffer.from(token);
  const isMatch =
    offeredBytes.length === tokenBytes.length && timingSafeEqual(offeredBytes, tokenBytes);

  return isMatch;
}

export type { TokenReader };
export { createTokenReader, matchesToken };
