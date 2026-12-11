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

describe("handing page sessions to a successor", () => {
  it("lets the successor admit a session the old process issued", () => {
    const old = createClockedAccess();
    const successor = createClockedAccess();
    const sessionId = old.pageAccess.redeemCode(old.pageAccess.mintCode());

    successor.pageAccess.adoptSessions(old.pageAccess.listSessions());
    const actual = successor.pageAccess.admitSession(sessionId);

    expect(actual).toBe(true);
  });

  it("hands over no code, so a code minted before the restart is refused after it", () => {
    const old = createClockedAccess();
    const successor = createClockedAccess();
    const code = old.pageAccess.mintCode();

    successor.pageAccess.adoptSessions(old.pageAccess.listSessions());
    const actualAfter = successor.pageAccess.redeemCode(code);
    const actualListed = old.pageAccess.listSessions();

    expect(actualAfter).toBeUndefined();
    expect(actualListed).toEqual([]);
  });

  it("keeps the session's creation time, so a restart never extends its 7 days", () => {
    const old = createClockedAccess();
    const successor = createClockedAccess();
    const sessionId = old.pageAccess.redeemCode(old.pageAccess.mintCode());

    old.clock.now = 6 * DAY_MS;
    old.pageAccess.admitSession(sessionId);
    successor.clock.now = 6 * DAY_MS;
    successor.pageAccess.adoptSessions(old.pageAccess.listSessions());
    successor.clock.now = 7 * DAY_MS + 1;
    const actual = successor.pageAccess.admitSession(sessionId);

    expect(actual).toBe(false);
  });

  it("refuses after the restart a code the page already used before it", () => {
    const old = createClockedAccess();
    const successor = createClockedAccess();
    const code = old.pageAccess.mintCode();

    old.pageAccess.redeemCode(code);
    successor.pageAccess.adoptSessions(old.pageAccess.listSessions());
    const actualOld = old.pageAccess.redeemCode(code);
    const actualSuccessor = successor.pageAccess.redeemCode(code);

    expect(actualOld).toBeUndefined();
    expect(actualSuccessor).toBeUndefined();
  });

  it("still mints codes that sign a new page in after adopting sessions, as the tray's Open does", () => {
    const old = createClockedAccess();
    const successor = createClockedAccess();

    old.pageAccess.redeemCode(old.pageAccess.mintCode());
    successor.pageAccess.adoptSessions(old.pageAccess.listSessions());
    const newSession = successor.pageAccess.redeemCode(successor.pageAccess.mintCode());
    const actual = successor.pageAccess.admitSession(newSession);

    expect(actual).toBe(true);
    expect(successor.pageAccess.listSessions()).toHaveLength(2);
  });

  it("adopts no session dated after its own clock", () => {
    const { clock, pageAccess } = createClockedAccess();

    clock.now = HOUR_MS;
    pageAccess.adoptSessions([
      { sessionId: "d".repeat(43), createdAt: clock.now, seenAt: clock.now + DAY_MS },
      { sessionId: "e".repeat(43), createdAt: clock.now + DAY_MS, seenAt: clock.now + DAY_MS },
    ]);

    expect(pageAccess.listSessions()).toEqual([]);
  });

  it("adopts no ended session and no session id of the wrong shape", () => {
    const { clock, pageAccess } = createClockedAccess();
    const live = "a".repeat(43);

    clock.now = 13 * HOUR_MS;
    pageAccess.adoptSessions([
      { sessionId: "b".repeat(43), createdAt: 0, seenAt: 0 },
      { sessionId: "short", createdAt: clock.now, seenAt: clock.now },
      { sessionId: `${"c".repeat(42)}!`, createdAt: clock.now, seenAt: clock.now },
      { sessionId: live, createdAt: clock.now, seenAt: clock.now },
    ]);

    const actual = pageAccess.listSessions().map((record) => record.sessionId);

    expect(actual).toEqual([live]);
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
