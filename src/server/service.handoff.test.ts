import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import type { PageSessionRecord } from "./access.page.ts";
import {
  composeHandoff,
  type HandoffChannel,
  isHandoffRequest,
  requestHandoff,
} from "./service.handoff.ts";

const SESSION: PageSessionRecord = { sessionId: "a".repeat(43), createdAt: 10, seenAt: 20 };

function createFakeChannel() {
  const events = new EventEmitter();
  const sent: unknown[] = [];
  const channel: HandoffChannel = {
    send: (message) => {
      sent.push(message);
    },
    on: (event, listener) => events.on(event, listener),
    off: (event, listener) => events.off(event, listener),
  };
  const fake = { channel, events, sent };

  return fake;
}

describe("requestHandoff", () => {
  it("asks the parent once and adopts the sessions it answers with", async () => {
    const { channel, events, sent } = createFakeChannel();

    const pending = requestHandoff(channel, 1000);
    events.emit("message", { kind: "something-else" });
    events.emit("message", composeHandoff([SESSION]));
    const actual = await pending;

    const expectedRequests = 1;

    expect(actual).toEqual([SESSION]);
    expect(sent).toHaveLength(expectedRequests);
    expect(isHandoffRequest(sent[0])).toBe(true);
    expect(events.listenerCount("message")).toBe(0);
  });

  it("starts with no session when the parent never answers", async () => {
    const { channel, events } = createFakeChannel();

    const actual = await requestHandoff(channel, 20);

    expect(actual).toEqual([]);
    expect(events.listenerCount("message")).toBe(0);
  });

  it("drops entries that are not sessions", async () => {
    const { channel, events } = createFakeChannel();

    const pending = requestHandoff(channel, 1000);
    events.emit("message", {
      kind: "handoff",
      sessions: [SESSION, { sessionId: 7 }, "text", { sessionId: "b", createdAt: "x", seenAt: 1 }],
    });
    const actual = await pending;

    expect(actual).toEqual([SESSION]);
  });
});
