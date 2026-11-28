import { describe, expect, it } from "vitest";
import { maskSecret, redactSecrets } from "./secret.redact.ts";

const SAMPLE_KEY = "gsk_9fKq2LmZx81RtYbV0wPd";

describe("redactSecrets", () => {
  it("removes a full key", () => {
    const text = `Invalid API Key: ${SAMPLE_KEY}.`;

    const expected = "Invalid API Key: [redacted].";
    const actual = redactSecrets(text, [SAMPLE_KEY]);

    expect(actual).toBe(expected);
  });

  it("removes an echoed piece of 8 characters or more", () => {
    const text = "Incorrect API key provided: gsk_9fKq2L*********0wPd";

    const expected = "Incorrect API key provided: [redacted]*********0wPd";
    const actual = redactSecrets(text, [SAMPLE_KEY]);

    expect(actual).toBe(expected);
  });

  it("keeps a piece shorter than 8 characters", () => {
    const text = "key ending 0wPd was rejected";

    const expected = text;
    const actual = redactSecrets(text, [SAMPLE_KEY]);

    expect(actual).toBe(expected);
  });

  it("removes every secret given, an account id included", () => {
    const accountId = "a1b2c3d4e5f60718";
    const text = `account ${accountId} token ${SAMPLE_KEY}`;

    const expected = "account [redacted] token [redacted]";
    const actual = redactSecrets(text, [SAMPLE_KEY, accountId]);

    expect(actual).toBe(expected);
  });

  it("removes an entire short key without removing unrelated text", () => {
    const text = "Invalid API Key: short; nothing else to hide";

    const expected = "Invalid API Key: [redacted]; nothing else to hide";
    const actual = redactSecrets(text, ["short", ""]);

    expect(actual).toBe(expected);
  });

  it("keeps characters outside the basic plane intact", () => {
    const text = `🔑 ${SAMPLE_KEY} 🔑`;

    const expected = "🔑 [redacted] 🔑";
    const actual = redactSecrets(text, [SAMPLE_KEY]);

    expect(actual).toBe(expected);
  });
});

describe("maskSecret", () => {
  it("shows only the last 4 characters of a long key", () => {
    const expected = "••••0wPd";
    const actual = maskSecret(SAMPLE_KEY);

    expect(actual).toBe(expected);
  });

  it("shows nothing of a key of 8 characters or fewer", () => {
    const expected = "••••";
    const actual = maskSecret("abcd1234");

    expect(actual).toBe(expected);
  });
});
