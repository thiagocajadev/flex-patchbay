import { describe, expect, it } from "vitest";
import type { StreamEvent, Usage } from "./conversation.contract.ts";
import { collectStream } from "./conversation.stream.ts";

const OPENING: StreamEvent = {
  type: "message_start",
  id: "msg_01",
  model: "llama-3.3-70b-versatile",
  protocol: "openai-chat",
};

const USAGE: Usage = { inputTokens: 120, outputTokens: 42 };

function closeWith(stopReason: "end_turn" | "tool_use"): StreamEvent {
  const closing: StreamEvent = { type: "message_end", stopReason, usage: USAGE };

  return closing;
}

describe("collectStream", () => {
  it("assembles reasoning, text and a tool call whose input arrives in fragments", () => {
    const events: StreamEvent[] = [
      OPENING,
      { type: "reasoning_delta", index: 0, text: "The user wants " },
      { type: "reasoning_delta", index: 0, text: "the weather.", signature: "sig-a" },
      { type: "reasoning_delta", index: 0, text: "", signature: "sig-b" },
      { type: "part_end", index: 0 },
      { type: "text_delta", index: 1, text: "Checking " },
      { type: "text_delta", index: 1, text: "Lisbon now." },
      { type: "tool_call_start", index: 2, id: "call_7", name: "get_weather" },
      { type: "tool_call_delta", index: 2, inputJson: '{"city":' },
      { type: "tool_call_delta", index: 2, inputJson: '"Lisbon"}' },
      { type: "part_end", index: 2 },
      closeWith("tool_use"),
    ];

    const expected = {
      isOk: true,
      value: {
        id: "msg_01",
        model: "llama-3.3-70b-versatile",
        content: [
          {
            type: "reasoning",
            text: "The user wants the weather.",
            signature: "sig-asig-b",
            origin: "openai-chat",
          },
          { type: "text", text: "Checking Lisbon now." },
          { type: "tool_call", id: "call_7", name: "get_weather", input: { city: "Lisbon" } },
        ],
        stopReason: "tool_use",
        usage: USAGE,
      },
    };
    const actual = collectStream(events);

    expect(actual).toEqual(expected);
  });

  it("orders parts by index, not by arrival", () => {
    const events: StreamEvent[] = [
      OPENING,
      { type: "text_delta", index: 1, text: "second" },
      { type: "text_delta", index: 0, text: "first" },
      closeWith("end_turn"),
    ];

    const expectedTexts = ["first", "second"];
    const actual = collectStream(events);
    const actualTexts = actual.isOk
      ? actual.value.content.map((part) => (part.type === "text" ? part.text : part.type))
      : [];

    expect(actualTexts).toEqual(expectedTexts);
  });

  it("reads a tool call with no input fragments as an empty object", () => {
    const events: StreamEvent[] = [
      OPENING,
      { type: "tool_call_start", index: 0, id: "call_1", name: "list_files" },
      closeWith("tool_use"),
    ];

    const expectedInput = {};
    const actual = collectStream(events);
    const firstPart = actual.isOk ? actual.value.content[0] : undefined;
    const actualInput = firstPart?.type === "tool_call" ? firstPart.input : undefined;

    expect(actualInput).toEqual(expectedInput);
  });

  it("returns an error naming the index when tool call input is not valid JSON", () => {
    const events: StreamEvent[] = [
      OPENING,
      { type: "tool_call_start", index: 3, id: "call_2", name: "get_weather" },
      { type: "tool_call_delta", index: 3, inputJson: '{"city": "Lis' },
      closeWith("tool_use"),
    ];

    const expected = {
      isOk: false,
      error: { reason: "the tool call input is not a JSON object", index: 3 },
    };
    const actual = collectStream(events);

    expect(actual).toEqual(expected);
  });

  it("returns an error when the stream does not open with message_start", () => {
    const events: StreamEvent[] = [
      { type: "text_delta", index: 0, text: "hi" },
      closeWith("end_turn"),
    ];

    const expectedReason = "the stream does not open with message_start";
    const actual = collectStream(events);
    const actualReason = actual.isOk ? undefined : actual.error.reason;

    expect(actualReason).toBe(expectedReason);
  });

  it("returns an error when the stream ends without message_end", () => {
    const events: StreamEvent[] = [OPENING, { type: "text_delta", index: 0, text: "cut off" }];

    const expectedReason = "the stream does not close with message_end";
    const actual = collectStream(events);
    const actualReason = actual.isOk ? undefined : actual.error.reason;

    expect(actualReason).toBe(expectedReason);
  });

  it("returns an error when a delta changes the kind of an open part", () => {
    const events: StreamEvent[] = [
      OPENING,
      { type: "text_delta", index: 0, text: "hello" },
      { type: "tool_call_delta", index: 0, inputJson: "{}" },
      closeWith("end_turn"),
    ];

    const expected = {
      isOk: false,
      error: { reason: "a tool_call delta arrives on a text part", index: 0 },
    };
    const actual = collectStream(events);

    expect(actual).toEqual(expected);
  });

  it("returns an error when a delta arrives after part_end", () => {
    const events: StreamEvent[] = [
      OPENING,
      { type: "text_delta", index: 0, text: "done" },
      { type: "part_end", index: 0 },
      { type: "text_delta", index: 0, text: " again" },
      closeWith("end_turn"),
    ];

    const expected = {
      isOk: false,
      error: { reason: "a text delta arrives after part_end", index: 0 },
    };
    const actual = collectStream(events);

    expect(actual).toEqual(expected);
  });

  it("returns an error when a tool call delta arrives before its start", () => {
    const events: StreamEvent[] = [
      OPENING,
      { type: "tool_call_delta", index: 0, inputJson: "{}" },
      closeWith("tool_use"),
    ];

    const expected = {
      isOk: false,
      error: { reason: "tool_call_delta arrives before tool_call_start", index: 0 },
    };
    const actual = collectStream(events);

    expect(actual).toEqual(expected);
  });

  it("returns an error when message_end appears before the last event", () => {
    const events: StreamEvent[] = [
      OPENING,
      closeWith("end_turn"),
      { type: "text_delta", index: 0, text: "late" },
      closeWith("end_turn"),
    ];

    const expectedReason = "message_end appears in the middle of the stream";
    const actual = collectStream(events);
    const actualReason = actual.isOk ? undefined : actual.error.reason;

    expect(actualReason).toBe(expectedReason);
  });
});
