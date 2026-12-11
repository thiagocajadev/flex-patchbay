import { describe, expect, it } from "vitest";
import { composePageCookieName, composePageEntry, createPageAccess } from "./access.page.ts";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function createClockedAccess() {
  const clock = { now: 0 };
  const pageAccess = createPageAccess({ now: () => clock.now });
  const clocked = { clock, pageAccess };

  return clocked;
}

describe("createPageAccess", () => {
  it("turns a fresh code into a session the page can use", () => {
    const { pageAccess } = createClockedAccess();
    const sessionId = pageAccess.redeemCode(pageAccess.mintCode());

    const actual = pageAccess.admitSession(sessionId);

    expect(sessionId).toBeDefined();
    expect(actual).toBe(true);
  });

  it("redeems a code once only", () => {
    const { pageAccess } = createClockedAccess();
    const code = pageAccess.mintCode();

    pageAccess.redeemCode(code);
    const actual = pageAccess.redeemCode(code);

    expect(actual).toBeUndefined();
  });

  it("refuses a code after two minutes", () => {
    const { clock, pageAccess } = createClockedAccess();
    const code = pageAccess.mintCode();

    clock.now += 120_000;
    const actual = pageAccess.redeemCode(code);

    expect(actual).toBeUndefined();
  });

  it("refuses a code it never minted and a missing session", () => {
    const { pageAccess } = createClockedAccess();

    const actualCode = pageAccess.redeemCode("made-up-code");
    const actualSession = pageAccess.admitSession(undefined);
    const actualUnknown = pageAccess.admitSession("made-up-session");

    expect(actualCode).toBeUndefined();
    expect(actualSession).toBe(false);
    expect(actualUnknown).toBe(false);
  });

  it("ends a session idle for more than 12 hours", () => {
    const { clock, pageAccess } = createClockedAccess();
    const sessionId = pageAccess.redeemCode(pageAccess.mintCode());

    clock.now += 12 * HOUR_MS + 1;
    const actual = pageAccess.admitSession(sessionId);

    expect(actual).toBe(false);
  });

  it("ends an active session after 7 days", () => {
    const { clock, pageAccess } = createClockedAccess();
    const sessionId = pageAccess.redeemCode(pageAccess.mintCode());

    for (let day = 0; day < 7; day += 1) {
      clock.now += DAY_MS / 2;
      pageAccess.admitSession(sessionId);
      clock.now += DAY_MS / 2;
      pageAccess.admitSession(sessionId);
    }

    clock.now += 1;
    const actual = pageAccess.admitSession(sessionId);

    expect(actual).toBe(false);
  });
});

describe("composePageEntry", () => {
  it("puts the code in the query and keeps a hash screen after it", () => {
    const address = "http://127.0.0.1:4180/#/status";

    const expected = "http://127.0.0.1:4180/?code=abc#/status";
    const actual = composePageEntry(address, "abc");

    expect(actual).toBe(expected);
  });
});

describe("composePageCookieName", () => {
  it("names the cookie after the proxy's port", () => {
    const expected = "flex-patchbay-4199";
    const actual = composePageCookieName("http://127.0.0.1:4199");

    expect(actual).toBe(expected);
  });
});
