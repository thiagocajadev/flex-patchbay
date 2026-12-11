import { createHmac, randomBytes } from "node:crypto";
import { matchesToken } from "./access.token.ts";

const NONCE_BYTES = 24;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const PROOF_LABEL = "flex-patchbay-identity";

// why: the proxy proves it holds the token before the CLI sends it, so a program another user started on the port first never receives it; the port is in the proof, so a listener on 4180 cannot relay the nonce to this user's proxy on 4181 and pass its answer off as its own (fix review B1)
function composeIdentityProof(token: string, port: string, nonce: string): string {
  const proof = createHmac("sha256", token)
    .update(`${PROOF_LABEL}:${port}:${nonce}`)
    .digest("base64url");

  return proof;
}

function matchesIdentityProof(
  offered: string | undefined,
  expected: { token: string; port: string; nonce: string },
): boolean {
  const proof = composeIdentityProof(expected.token, expected.port, expected.nonce);
  const isMatch = matchesToken(offered, proof);

  return isMatch;
}

function createNonce(): string {
  const nonce = randomBytes(NONCE_BYTES).toString("base64url");

  return nonce;
}

function isNonce(value: string | undefined): value is string {
  const isValid = value !== undefined && NONCE_PATTERN.test(value);

  return isValid;
}

export { composeIdentityProof, createNonce, isNonce, matchesIdentityProof };
