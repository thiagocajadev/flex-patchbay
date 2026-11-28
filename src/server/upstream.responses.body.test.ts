import { describe, expect, it } from "vitest";
import type { ConversationRequest, Message } from "./conversation.contract.ts";
import { buildResponsesBody } from "./upstream.responses.body.ts";

const TOOL_ROUND: Message[] = [
  { role: "user", content: [{ type: "text", text: "Open a.ts" }] },
  {
    role: "assistant",
    content: [
      { type: "reasoning", text: "Read it first.", origin: "openai-responses" },
      { type: "text", text: "Reading it." },
      { type: "tool_call", id: "call_a", name: "read", input: { path: "a.ts" } },
    ],
  },
  {
    role: "user",
    content: [
      {
        type: "tool_result",
        toolCallId: "call_a",
        content: [
          { type: "text", text: "export {}" },
          { type: "image", source: { kind: "base64", mediaType: "image/png", data: "iVBO" } },
        ],
        isError: false,
      },
      { type: "text", text: "And b.ts?" },
    ],
  },
];

function requestWith(overrides: Partial<ConversationRequest>): ConversationRequest {
  const request: ConversationRequest = {
    model: "gpt-6.2-sol",
    messages: TOOL_ROUND,
    stream: true,
    ...overrides,
  };

  return request;
}

describe("buildResponsesBody", () => {
  it("sends a tool round as input items, with the call and its output paired by call_id", () => {
    const expectedInput = [
      { role: "user", content: [{ type: "input_text", text: "Open a.ts" }] },
      { role: "assistant", content: [{ type: "output_text", text: "Reading it." }] },
      { type: "function_call", call_id: "call_a", name: "read", arguments: '{"path":"a.ts"}' },
      { type: "function_call_output", call_id: "call_a", output: "export {}" },
      {
        role: "user",
        content: [
          { type: "input_image", image_url: "data:image/png;base64,iVBO" },
          { type: "input_text", text: "And b.ts?" },
        ],
      },
    ];

    const actual = buildResponsesBody(requestWith({ system: "Be brief." }));

    expect(actual.input).toEqual(expectedInput);
    expect(actual.instructions).toBe("Be brief.");
  });

  it("sends the tools, the choice, the effort with a summary and the output limit, never stored", () => {
    const expected = {
      model: "gpt-6.2-sol",
      tools: [
        {
          type: "function",
          name: "read",
          description: "Read a file",
          parameters: { type: "object" },
          strict: false,
        },
      ],
      tool_choice: { type: "function", name: "read" },
      max_output_tokens: 256,
      reasoning: { effort: "high", summary: "auto" },
      stream: true,
      store: false,
    };

    const actual = buildResponsesBody(
      requestWith({
        messages: [],
        tools: [{ name: "read", description: "Read a file", inputSchema: { type: "object" } }],
        toolChoice: { name: "read" },
        maxOutputTokens: 256,
        reasoning: { effort: "high" },
      }),
    );

    expect(actual).toEqual({ ...expected, input: [] });
  });

  it("leaves out stop, temperature and top_p, and reasoning when no effort is asked", () => {
    const expectedAbsent = ["stop", "temperature", "top_p", "reasoning", "instructions"];

    const actual = buildResponsesBody(
      requestWith({ stopSequences: ["END"], temperature: 0.2, topP: 0.9 }),
    );
    const actualPresent = expectedAbsent.filter((field) => field in actual);

    expect(actualPresent).toEqual([]);
  });

  it("keeps an assistant turn's text and calls in their order, leaving empty text out", () => {
    const messages: Message[] = [
      {
        role: "assistant",
        content: [
          { type: "tool_call", id: "call_a", name: "read", input: {} },
          { type: "text", text: "" },
          { type: "text", text: "Then the list." },
          { type: "tool_call", id: "call_b", name: "list", input: {} },
        ],
      },
    ];

    const expectedInput = [
      { type: "function_call", call_id: "call_a", name: "read", arguments: "{}" },
      { role: "assistant", content: [{ type: "output_text", text: "Then the list." }] },
      { type: "function_call", call_id: "call_b", name: "list", arguments: "{}" },
    ];
    const actual = buildResponsesBody(requestWith({ messages }));

    expect(actual.input).toEqual(expectedInput);
  });

  it("marks a failed tool result, and keeps a system message in place", () => {
    const messages: Message[] = [
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            toolCallId: "call_b",
            content: [{ type: "text", text: "not found" }],
            isError: true,
          },
        ],
      },
      { role: "system", content: [{ type: "text", text: "Keep it short." }] },
    ];

    const expectedInput = [
      { type: "function_call_output", call_id: "call_b", output: "Error: not found" },
      { role: "system", content: [{ type: "input_text", text: "Keep it short." }] },
    ];
    const actual = buildResponsesBody(requestWith({ messages }));

    expect(actual.input).toEqual(expectedInput);
  });
});
