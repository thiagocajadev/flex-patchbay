const MIN_ECHOED_LENGTH = 8;
const REDACTED_MARK = "[redacted]";

function redactSecrets(text: string, secrets: readonly string[]): string {
  const pieces = collectSecretPieces(secrets);

  if (pieces.size === 0) {
    return text;
  }

  const covered = markCoveredCharacters(text, pieces);
  const redacted = replaceCoveredRuns(text, covered);

  return redacted;
}

// why: providers echo part of a rejected key, so any 8-character piece of it counts as the key
function collectSecretPieces(secrets: readonly string[]): Set<string> {
  const pieces = new Set<string>();

  for (const secret of secrets) {
    const trimmed = secret.trim();

    if (trimmed !== "" && trimmed.length < MIN_ECHOED_LENGTH) {
      pieces.add(trimmed);
    }

    for (let start = 0; start + MIN_ECHOED_LENGTH <= trimmed.length; start += 1) {
      pieces.add(trimmed.slice(start, start + MIN_ECHOED_LENGTH));
    }
  }

  return pieces;
}

function markCoveredCharacters(text: string, pieces: ReadonlySet<string>): boolean[] {
  const covered = Array.from({ length: text.length }, () => false);

  for (let start = 0; start + MIN_ECHOED_LENGTH <= text.length; start += 1) {
    const isSecretPiece = pieces.has(text.slice(start, start + MIN_ECHOED_LENGTH));

    if (isSecretPiece) {
      covered.fill(true, start, start + MIN_ECHOED_LENGTH);
    }
  }

  for (const piece of pieces) {
    if (piece.length >= MIN_ECHOED_LENGTH) {
      continue;
    }

    let start = text.indexOf(piece);

    while (start !== -1) {
      covered.fill(true, start, start + piece.length);
      start = text.indexOf(piece, start + 1);
    }
  }

  return covered;
}

function replaceCoveredRuns(text: string, covered: readonly boolean[]): string {
  let redacted = "";

  // why: positions count UTF-16 units, the same unit markCoveredCharacters indexed
  for (const [position, character] of text.split("").entries()) {
    const isRunStart = covered[position] && !covered[position - 1];

    if (isRunStart) {
      redacted = `${redacted}${REDACTED_MARK}`;
    }

    if (!covered[position]) {
      redacted = `${redacted}${character}`;
    }
  }

  return redacted;
}

function maskSecret(secret: string): string {
  const visibleTail = secret.length > MIN_ECHOED_LENGTH ? secret.slice(-4) : "";
  const masked = `••••${visibleTail}`;

  return masked;
}

export { maskSecret, REDACTED_MARK, redactSecrets };
