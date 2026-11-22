import { describe, expect, it } from "vitest";
import { createResponsesStream, formatResponses, parseResponses } from "./inbound.responses.ts";

describe("Responses adapter", () => {
  it("flattens namespace functions and retains the wire name", () => {
    const body = {
      model: "codex-model",
      stream: true,
      input: [
        { role: "developer", content: "Be concise" },
        { role: "user", content: [{ type: "input_text", text: "Hello" }] },
      ],
      tools: [
        {
          type: "namespace",
          name: "functions",
          tools: [{ type: "function", name: "lookup", parameters: { type: "object" } }],
        },
      ],
    };

    const actual = parseResponses(body);

    expect(actual).toMatchObject({
      isOk: true,
      value: { request: { system: "Be concise", tools: [{ name: "functions__lookup" }] } },
    });

    if (actual.isOk) {
      const expectedWire = { name: "lookup", namespace: "functions" };

      expect(actual.value.toolNames.get("functions__lookup")).toEqual(expectedWire);
    }
  });

  it("rejects a hosted tool that upstream providers cannot execute", () => {
    const actual = parseResponses({
      model: "codex-model",
      input: "Hello",
      tools: [{ type: "web_search" }],
    });

    expect(actual).toMatchObject({ isOk: false, error: { code: "UNSUPPORTED_FEATURE" } });
  });

  it("rejects a negative output-token limit", () => {
    const actual = parseResponses({ model: "codex-model", input: "Hello", max_output_tokens: -1 });

    expect(actual).toMatchObject({ isOk: false, error: { code: "INVALID_INPUT" } });
  });

  it("emits complete tool calls in output_item.done and completes the stream", () => {
    const parsed = parseResponses({
      model: "codex-model",
      input: "Hello",
      tools: [{ type: "function", name: "lookup", parameters: { type: "object" } }],
    });

    if (!parsed.isOk) {
      throw new Error("valid fixture must parse");
    }

    const stream = createResponsesStream(parsed.value);
    const actual = [
      stream.push({
        type: "message_start",
        id: "response-1",
        model: "upstream",
        protocol: "openai-chat",
      }),
      stream.push({ type: "tool_call_start", index: 0, id: "call-1", name: "lookup" }),
      stream.push({ type: "tool_call_delta", index: 0, inputJson: '{"key":"a"}' }),
      stream.push({ type: "part_end", index: 0 }),
      stream.push({
        type: "message_end",
        stopReason: "tool_use",
        usage: { inputTokens: 2, outputTokens: 1 },
      }),
    ].join("");

    expect(actual).toContain("event: response.output_item.done");
    expect(actual).toContain('"arguments":"{\\"key\\":\\"a\\"}"');
    expect(actual).toContain("event: response.completed");
    expect(actual).toContain('"output":[{"type":"function_call"');
  });

  it("formats a completed response with native function names", () => {
    const parsed = parseResponses({
      model: "codex-model",
      input: "Hello",
      tools: [
        {
          type: "namespace",
          name: "functions",
          tools: [{ type: "function", name: "lookup", parameters: { type: "object" } }],
        },
      ],
    });

    if (!parsed.isOk) {
      throw new Error("valid fixture must parse");
    }

    const actual = formatResponses(
      {
        id: "response-1",
        model: "upstream",
        content: [{ type: "tool_call", id: "call-1", name: "functions__lookup", input: {} }],
        stopReason: "tool_use",
        usage: { inputTokens: 2, outputTokens: 1 },
      },
      parsed.value,
    );

    expect(actual).toMatchObject({
      status: "completed",
      output: [{ name: "lookup", namespace: "functions" }],
    });
  });

  it("maps a namespaced function_call back to its canonical tool", () => {
    const actual = parseResponses({
      model: "codex-model",
      input: [
        {
          type: "function_call",
          call_id: "call-1",
          name: "lookup",
          namespace: "functions",
          arguments: "",
        },
        { type: "function_call_output", call_id: "call-1", output: "found" },
      ],
      tools: [
        {
          type: "namespace",
          name: "functions",
          tools: [{ type: "function", name: "lookup", parameters: { type: "object" } }],
        },
      ],
    });

    expect(actual).toMatchObject({
      isOk: true,
      value: {
        request: {
          messages: [
            { role: "assistant", content: [{ name: "functions__lookup", input: {} }] },
            { role: "user" },
          ],
        },
      },
    });
  });

  it("merges parallel calls and their outputs into one assistant and one user message", () => {
    const parsed = parseResponses({
      model: "codex-model",
      input: [
        { role: "user", content: "Look up a and b" },
        { type: "function_call", call_id: "call-a", name: "lookup", arguments: '{"key":"a"}' },
        { type: "function_call", call_id: "call-b", name: "lookup", arguments: '{"key":"b"}' },
        { type: "function_call_output", call_id: "call-a", output: "A" },
        { type: "function_call_output", call_id: "call-b", output: "B" },
      ],
      tools: [{ type: "function", name: "lookup", parameters: { type: "object" } }],
    });
    const actualRoles = parsed.isOk
      ? parsed.value.request.messages.map((message) => message.role)
      : [];
    const actualCalls = parsed.isOk ? parsed.value.request.messages[1]?.content.length : 0;
    const expectedRoles = ["user", "assistant", "user"];
    const expectedCalls = 2;

    expect(actualRoles).toEqual(expectedRoles);
    expect(actualCalls).toBe(expectedCalls);
  });

  it("carries signed Anthropic thinking through encrypted_content and back", () => {
    const parsed = parseResponses({ model: "codex-model", input: "Hello" });

    if (!parsed.isOk) {
      throw new Error("valid fixture must parse");
    }

    const stream = createResponsesStream(parsed.value);
    const rendered = [
      stream.push({
        type: "message_start",
        id: "r-1",
        model: "claude",
        protocol: "anthropic-messages",
      }),
      stream.push({ type: "reasoning_delta", index: 0, text: "plan" }),
      stream.push({ type: "reasoning_delta", index: 0, text: "", signature: "signed" }),
      stream.push({ type: "part_end", index: 0 }),
    ].join("");
    const done = rendered
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice("data: ".length)))
      .find((event) => event.type === "response.output_item.done");
    const replayed = parseResponses({
      model: "codex-model",
      input: [done.item, { type: "function_call", call_id: "c", name: "lookup", arguments: "{}" }],
    });

    expect(done.item.encrypted_content).toEqual(expect.any(String));
    expect(replayed).toMatchObject({
      isOk: true,
      value: {
        request: {
          messages: [
            {
              role: "assistant",
              content: [
                {
                  type: "reasoning",
                  text: "plan",
                  signature: "signed",
                  origin: "anthropic-messages",
                },
                { type: "tool_call", id: "c" },
              ],
            },
          ],
        },
      },
    });
  });

  it("numbers output items from zero and completes empty arguments as an object", () => {
    const parsed = parseResponses({
      model: "codex-model",
      input: "Hello",
      tools: [{ type: "function", name: "lookup", parameters: { type: "object" } }],
    });

    if (!parsed.isOk) {
      throw new Error("valid fixture must parse");
    }

    const stream = createResponsesStream(parsed.value);
    const actual = [
      stream.push({ type: "message_start", id: "r-1", model: "upstream", protocol: "openai-chat" }),
      stream.push({ type: "tool_call_start", index: 3, id: "call-1", name: "lookup" }),
      stream.push({ type: "part_end", index: 3 }),
    ].join("");

    expect(actual).toContain('"output_index":0');
    expect(actual).not.toContain('"output_index":3');
    expect(actual).toContain('"arguments":"{}","status":"completed"');
  });

  it("turns reasoning off for effort none and maps minimal to low", () => {
    const off = parseResponses({ model: "m", input: "Hi", reasoning: { effort: "none" } });
    const minimal = parseResponses({ model: "m", input: "Hi", reasoning: { effort: "minimal" } });
    const actualOff = off.isOk ? off.value.request.reasoning : "failed";
    const actualMinimal = minimal.isOk ? minimal.value.request.reasoning : "failed";
    const expectedMinimal = { effort: "low" };

    expect(actualOff).toBeUndefined();
    expect(actualMinimal).toEqual(expectedMinimal);
  });
});
