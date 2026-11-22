import type { ReasoningRequest, ToolChoice, ToolDefinition } from "./conversation.contract.ts";
import { type InboundResult, isRecord, readEffort, rejectInput } from "./inbound.contract.ts";
import { readNumber, readPath, readString } from "./json.read.ts";

function parseSystem(value: unknown): InboundResult<string | undefined> {
  if (value === undefined || typeof value === "string") {
    const accepted: InboundResult<string | undefined> = { isOk: true, value };

    return accepted;
  }

  if (
    Array.isArray(value) &&
    value.every(
      (block) =>
        readString(block, ["type"]) === "text" && typeof readPath(block, ["text"]) === "string",
    )
  ) {
    const accepted: InboundResult<string | undefined> = {
      isOk: true,
      value: value.map((block) => readString(block, ["text"])).join("\n\n"),
    };

    return accepted;
  }

  const rejected = rejectInput("system must be text or an array of text blocks");

  return rejected;
}

function parseTools(value: unknown): InboundResult<ToolDefinition[] | undefined> {
  if (value === undefined) {
    const accepted: InboundResult<undefined> = { isOk: true, value: undefined };

    return accepted;
  }

  if (!Array.isArray(value)) {
    const rejected = rejectInput("tools must be an array");

    return rejected;
  }

  const tools: ToolDefinition[] = [];

  for (const [index, tool] of value.entries()) {
    const type = readString(tool, ["type"]);

    if (type !== undefined && type !== "custom") {
      const rejected = rejectInput(
        `tools[${index}].type ${type} is a server tool that cannot run through this proxy`,
        "UNSUPPORTED_FEATURE",
      );

      return rejected;
    }

    if (!isRecord(tool) || typeof tool.name !== "string" || !isRecord(tool.input_schema)) {
      const rejected = rejectInput(`tools[${index}] requires name and input_schema`);

      return rejected;
    }

    tools.push({
      name: tool.name,
      description: typeof tool.description === "string" ? tool.description : undefined,
      inputSchema: tool.input_schema,
    });
  }

  const accepted: InboundResult<typeof tools> = { isOk: true, value: tools };

  return accepted;
}

function parseToolChoice(value: unknown): InboundResult<ToolChoice | undefined> {
  if (value === undefined) {
    const accepted: InboundResult<undefined> = { isOk: true, value: undefined };

    return accepted;
  }

  const type = readString(value, ["type"]);
  const name = readString(value, ["name"]);
  const choice: ToolChoice | undefined =
    type === "auto"
      ? "auto"
      : type === "none"
        ? "none"
        : type === "any"
          ? "required"
          : type === "tool" && name !== undefined
            ? { name }
            : undefined;

  if (choice === undefined) {
    const rejected = rejectInput("tool_choice must be auto, none, any or a named tool");

    return rejected;
  }

  const accepted: InboundResult<ToolChoice> = { isOk: true, value: choice };

  return accepted;
}

// why: Claude Code sends thinking and output_config.effort together; "disabled" wins over any effort
function readThinking(body: Record<string, unknown>): ReasoningRequest | undefined {
  const type = readString(body, ["thinking", "type"]);
  const effort = readEffort(readPath(body, ["output_config", "effort"]));
  const budgetTokens = readNumber(body, ["thinking", "budget_tokens"]);
  const reasoning: ReasoningRequest | undefined =
    type === "disabled"
      ? undefined
      : effort !== undefined
        ? effort
        : type === "enabled" && budgetTokens !== undefined
          ? { budgetTokens }
          : type === "enabled" || type === "adaptive"
            ? {}
            : undefined;

  return reasoning;
}

export { parseSystem, parseToolChoice, parseTools, readThinking };
