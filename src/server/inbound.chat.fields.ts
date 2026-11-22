import type { ToolChoice, ToolDefinition } from "./conversation.contract.ts";
import { type InboundResult, isRecord, rejectInput } from "./inbound.contract.ts";
import { readPath, readString } from "./json.read.ts";

function parseChatTools(value: unknown): InboundResult<ToolDefinition[] | undefined> {
  if (value === undefined) {
    const empty: InboundResult<undefined> = { isOk: true, value: undefined };

    return empty;
  }

  if (!Array.isArray(value)) {
    const rejected = rejectInput("tools must be an array");

    return rejected;
  }

  const tools: ToolDefinition[] = [];

  for (const [index, tool] of value.entries()) {
    const name = readString(tool, ["function", "name"]);
    const schema = readPath(tool, ["function", "parameters"]);

    if (readString(tool, ["type"]) !== "function" || name === undefined || !isRecord(schema)) {
      const rejected = rejectInput(
        `tools[${index}] must be a function with parameters`,
        "UNSUPPORTED_FEATURE",
      );

      return rejected;
    }

    tools.push({
      name,
      description: readString(tool, ["function", "description"]),
      inputSchema: schema,
    });
  }

  const accepted: InboundResult<typeof tools> = { isOk: true, value: tools };

  return accepted;
}

function parseChatToolChoice(value: unknown): InboundResult<ToolChoice | undefined> {
  if (value === undefined || value === "auto" || value === "none" || value === "required") {
    const accepted: InboundResult<ToolChoice | undefined> = { isOk: true, value };

    return accepted;
  }

  const name = readString(value, ["function", "name"]);

  if (readString(value, ["type"]) === "function" && name !== undefined) {
    const accepted: InboundResult<ToolChoice> = { isOk: true, value: { name } };

    return accepted;
  }

  const rejected = rejectInput("tool_choice must be auto, none, required or a named function");

  return rejected;
}

export { parseChatToolChoice, parseChatTools };
