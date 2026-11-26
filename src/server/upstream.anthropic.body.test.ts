import { describe, expect, it } from "vitest";
import type { ConversationRequest, Message } from "./conversation.contract.ts";
import { buildMessagesBody } from "./upstream.anthropic.body.ts";

const TOOL_TURN: Message = {
  role: "assistant",
  content: [{ type: "tool_call", id: "call-1", name: "lookup", input: {} }],
};
const TOOL_RESULT: Message = {
  role: "user",
  content: [{ type: "tool_result", toolCallId: "call-1", content: [], isError: false }],
};

function requestWith(messages: Message[]): ConversationRequest {
  const request: ConversationRequest = {
    model: "claude-sonnet-5-5",
    messages,
    reasoning: { effort: "medium" },
    stream: true,
  };

  return request;
}

describe("buildMessagesBody", () => {
  it("leaves thinking off when the last tool turn lost its signed thinking", () => {
    const actual = buildMessagesBody(requestWith([TOOL_TURN, TOOL_RESULT]));

    expect(actual.thinking).toBeUndefined();
    expect(actual.output_config).toEqual({ effort: "medium" });
  });

  it("keeps thinking on when the last tool turn replays signed Anthropic thinking", () => {
    const signed: Message = {
      role: "assistant",
      content: [
        { type: "reasoning", text: "plan", signature: "signed", origin: "anthropic-messages" },
        ...TOOL_TURN.content,
      ],
    } as Message;
    const actual = buildMessagesBody(requestWith([signed, TOOL_RESULT]));
    const expectedThinking = { type: "adaptive", display: "summarized" };

    expect(actual.thinking).toEqual(expectedThinking);
  });

  it("sends a mid-conversation system message to Anthropic in place, leaving the top-level system alone", () => {
    const capturedTurn: Message[] = [
      { role: "user", content: [{ type: "text", text: "Responda apenas: ok" }] },
      { role: "system", content: [{ type: "text", text: "Reminder: keep answers short." }] },
    ];

    const actual = buildMessagesBody({
      ...requestWith(capturedTurn),
      system: "You are Claude Code.",
    });

    const expectedMessages = [
      { role: "user", content: [{ type: "text", text: "Responda apenas: ok" }] },
      { role: "system", content: [{ type: "text", text: "Reminder: keep answers short." }] },
    ];
    const expectedSystem = "You are Claude Code.";

    expect(actual.messages).toEqual(expectedMessages);
    expect(actual.system).toBe(expectedSystem);
  });
});
