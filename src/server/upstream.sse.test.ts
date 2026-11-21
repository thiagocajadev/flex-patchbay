import { describe, expect, it } from "vitest";
import { readSseMessages, type SseMessage } from "./upstream.sse.ts";

function bodyOf(...chunks: string[]): AsyncIterable<Uint8Array> {
  const encoder = new TextEncoder();
  const encoded = chunks.map((chunk) => encoder.encode(chunk));

  const body = {
    async *[Symbol.asyncIterator]() {
      yield* encoded;
    },
  };

  return body;
}

async function collectMessages(body: AsyncIterable<Uint8Array>): Promise<SseMessage[]> {
  const messages: SseMessage[] = [];

  for await (const message of readSseMessages(body)) {
    messages.push(message);
  }

  return messages;
}

describe("readSseMessages", () => {
  it("reads named events with their data", async () => {
    const body = bodyOf('event: ping\ndata: {}\n\nevent: message_stop\ndata: {"a":1}\n\n');

    const expected = [
      { event: "ping", data: "{}" },
      { event: "message_stop", data: '{"a":1}' },
    ];
    const actual = await collectMessages(body);

    expect(actual).toEqual(expected);
  });

  it("names an event without an event field message", async () => {
    const body = bodyOf("data: [DONE]\n\n");

    const expected = [{ event: "message", data: "[DONE]" }];
    const actual = await collectMessages(body);

    expect(actual).toEqual(expected);
  });

  it("joins a line split across chunks, a CRLF split between CR and LF included", async () => {
    const body = bodyOf("da", "ta: hel", "lo\r", "\ndata: world\r\n\r\n");

    const expected = [{ event: "message", data: "hello\nworld" }];
    const actual = await collectMessages(body);

    expect(actual).toEqual(expected);
  });

  it("joins a multibyte character split across chunks", async () => {
    const encoded = new TextEncoder().encode("data: olá\n\n");
    const body = {
      async *[Symbol.asyncIterator]() {
        yield encoded.slice(0, 9);
        yield encoded.slice(9);
      },
    };

    const expected = [{ event: "message", data: "olá" }];
    const actual = await collectMessages(body);

    expect(actual).toEqual(expected);
  });

  it("skips comments and keep-alive lines", async () => {
    const body = bodyOf(": OPENROUTER PROCESSING\n\n:\ndata: x\nid: 7\nretry: 10\n\n");

    const expected = [{ event: "message", data: "x" }];
    const actual = await collectMessages(body);

    expect(actual).toEqual(expected);
  });

  it("keeps the value after a colon with no space and an empty data field", async () => {
    const body = bodyOf("data:x\ndata\n\n");

    const expected = [{ event: "message", data: "x\n" }];
    const actual = await collectMessages(body);

    expect(actual).toEqual(expected);
  });

  it("dispatches the last event when the body ends without a blank line", async () => {
    const body = bodyOf("data: first\n\ndata: last\r");

    const expected = [
      { event: "message", data: "first" },
      { event: "message", data: "last" },
    ];
    const actual = await collectMessages(body);

    expect(actual).toEqual(expected);
  });

  it("resets the event name after a blank line with no data", async () => {
    const body = bodyOf("event: error\n\ndata: x\n\n");

    const expected = [{ event: "message", data: "x" }];
    const actual = await collectMessages(body);

    expect(actual).toEqual(expected);
  });
});
