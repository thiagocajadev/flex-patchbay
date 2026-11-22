import { describe, expect, it } from "vitest";
import type { FallbackRun } from "./fallback.engine.ts";
import { renderInboundStream, writeInboundStream } from "./inbound.stream.ts";

describe("renderInboundStream", () => {
  it("sends Anthropic pings while waiting without committing the model response", async () => {
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    async function* events() {
      await held;
      yield {
        isOk: true as const,
        event: {
          type: "message_start" as const,
          id: "message-1",
          model: "upstream",
          protocol: "openai-chat" as const,
        },
      };
      yield {
        isOk: true as const,
        event: {
          type: "message_end" as const,
          stopReason: "end_turn" as const,
          usage: { inputTokens: 1, outputTokens: 1 },
        },
      };
    }
    let isCommitted = false;
    const run: FallbackRun = {
      events: events(),
      markResponseSent: () => {
        isCommitted = true;
      },
    };
    const rendered = renderInboundStream({
      protocol: "anthropic-messages",
      displayModel: "claude-sonnet-5-5",
      run,
      heartbeatMs: 1,
    });
    const iterator = rendered[Symbol.asyncIterator]();

    const first = await iterator.next();
    release?.();
    const second = await iterator.next();
    const actualCommitted = isCommitted;

    expect(first.value).toMatchObject({ commitsResponse: false });
    expect(first.value?.bytes).toContain("event: ping");
    expect(second.value).toMatchObject({ commitsResponse: true });
    expect(actualCommitted).toBe(false);
  });

  it("commits only after the model chunk reaches the sink", async () => {
    let isCommitted = false;
    let didCommitBeforeNextEvent = false;
    async function* events() {
      yield {
        isOk: true as const,
        event: {
          type: "message_start" as const,
          id: "message-1",
          model: "upstream",
          protocol: "openai-chat" as const,
        },
      };
      yield { isOk: true as const, event: { type: "text_delta" as const, index: 0, text: "Hi" } };
      didCommitBeforeNextEvent = isCommitted;
      yield {
        isOk: true as const,
        event: {
          type: "message_end" as const,
          stopReason: "end_turn" as const,
          usage: { inputTokens: 1, outputTokens: 1 },
        },
      };
    }
    const written: string[] = [];
    const run: FallbackRun = {
      events: events(),
      markResponseSent: () => {
        isCommitted = true;
      },
    };

    await writeInboundStream(
      { protocol: "openai-chat", displayModel: "chat-model", run },
      async (bytes) => {
        written.push(bytes);
      },
    );
    const actualCommit = didCommitBeforeNextEvent;
    const actualWrites = written.length;
    const expectedWrites = 2;

    expect(actualCommit).toBe(true);
    expect(actualWrites).toBe(expectedWrites);
  });

  it("holds message_start so a failure right after it can still fall back", async () => {
    let isCommitted = false;
    let didCommitAfterStart = true;
    async function* events() {
      yield {
        isOk: true as const,
        event: {
          type: "message_start" as const,
          id: "message-a",
          model: "upstream",
          protocol: "openai-chat" as const,
        },
      };
      didCommitAfterStart = isCommitted;
      yield {
        isOk: true as const,
        event: {
          type: "message_start" as const,
          id: "message-b",
          model: "upstream",
          protocol: "openai-chat" as const,
        },
      };
      yield { isOk: true as const, event: { type: "text_delta" as const, index: 0, text: "Hi" } };
      yield {
        isOk: true as const,
        event: {
          type: "message_end" as const,
          stopReason: "end_turn" as const,
          usage: { inputTokens: 1, outputTokens: 1 },
        },
      };
    }
    const written: string[] = [];
    const run: FallbackRun = {
      events: events(),
      markResponseSent: () => {
        isCommitted = true;
      },
    };

    await writeInboundStream(
      {
        protocol: "anthropic-messages",
        displayModel: "claude-sonnet-5-5",
        run,
        heartbeatMs: 60_000,
      },
      async (bytes) => {
        written.push(bytes);
      },
    );
    const actualCommit = didCommitAfterStart;
    const actualStarts = written.join("").split("event: message_start").length - 1;
    const expectedStarts = 1;

    expect(actualCommit).toBe(false);
    expect(actualStarts).toBe(expectedStarts);
    expect(written.join("")).toContain('"id":"message-b"');
  });
});
