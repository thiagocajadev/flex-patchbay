import type { ToolDefinition } from "./conversation.contract.ts";
import {
  type InboundResult,
  isRecord,
  type ParsedConversation,
  readEffort,
  readRequiredText,
  rejectInput,
} from "./inbound.contract.ts";
import {
  parseResponsesInput,
  parseResponsesToolChoice,
  type ToolNames,
  type WireToolName,
} from "./inbound.responses.input.ts";
import { readPath, readString } from "./json.read.ts";

type ParsedResponses = ParsedConversation & { toolNames: ToolNames };

function parseResponses(body: unknown): InboundResult<ParsedResponses> {
  if (!isRecord(body)) {
    const rejected = rejectInput("request body must be an object");

    return rejected;
  }

  const model = readRequiredText(body.model, "model");

  if (!model.isOk) {
    return model;
  }

  const tools = parseResponsesTools(body.tools);

  if (!tools.isOk) {
    return tools;
  }

  const input = parseResponsesInput(body.input, tools.value.names);

  if (!input.isOk) {
    return input;
  }

  const toolChoice = parseResponsesToolChoice(body.tool_choice, tools.value.names);

  if (!toolChoice.isOk) {
    return toolChoice;
  }

  if (
    body.max_output_tokens !== undefined &&
    (!Number.isSafeInteger(body.max_output_tokens) || (body.max_output_tokens as number) <= 0)
  ) {
    const rejected = rejectInput("max_output_tokens must be a positive integer");

    return rejected;
  }

  const instructions = typeof body.instructions === "string" ? [body.instructions] : [];
  const reasoning = readEffort(readPath(body, ["reasoning", "effort"]));
  const request: ParsedResponses = {
    displayModel: model.value,
    toolNames: tools.value.names,
    request: {
      model: model.value,
      messages: input.value.messages,
      stream: body.stream === true,
      ...(instructions.length + input.value.instructions.length === 0
        ? {}
        : { system: [...instructions, ...input.value.instructions].join("\n\n") }),
      ...(tools.value.definitions.length === 0 ? {} : { tools: tools.value.definitions }),
      ...(toolChoice.value === undefined ? {} : { toolChoice: toolChoice.value }),
      ...(typeof body.max_output_tokens === "number"
        ? { maxOutputTokens: body.max_output_tokens }
        : {}),
      ...(reasoning === undefined ? {} : { reasoning }),
    },
  };
  const accepted: InboundResult<ParsedResponses> = { isOk: true, value: request };

  return accepted;
}

function parseResponsesTools(
  value: unknown,
): InboundResult<{ definitions: ToolDefinition[]; names: ToolNames }> {
  if (value === undefined) {
    const empty: InboundResult<{
      definitions: ToolDefinition[];
      names: ToolNames;
    }> = { isOk: true, value: { definitions: [], names: new Map() } };

    return empty;
  }

  if (!Array.isArray(value)) {
    const rejected = rejectInput("tools must be an array");

    return rejected;
  }

  const definitions: ToolDefinition[] = [];
  const names = new Map<string, WireToolName>();

  for (const [index, tool] of value.entries()) {
    if (!isRecord(tool)) {
      const rejected = rejectInput(`tools[${index}] must be an object`);

      return rejected;
    }

    if (tool.type === "function") {
      const parsed = parseFunction(tool, `tools[${index}]`, names);

      if (!parsed.isOk) {
        return parsed;
      }

      definitions.push(parsed.value);
      continue;
    }

    if (tool.type === "namespace" && typeof tool.name === "string" && Array.isArray(tool.tools)) {
      for (const [position, member] of tool.tools.entries()) {
        const parsed = parseFunction(
          member,
          `tools[${index}].tools[${position}]`,
          names,
          tool.name,
        );

        if (!parsed.isOk) {
          return parsed;
        }

        definitions.push(parsed.value);
      }

      continue;
    }

    const rejected = rejectInput(
      `tools[${index}].type ${String(tool.type)} cannot run through this proxy`,
      "UNSUPPORTED_FEATURE",
    );

    return rejected;
  }

  const accepted: InboundResult<{
    definitions: ToolDefinition[];
    names: ToolNames;
  }> = { isOk: true, value: { definitions, names } };

  return accepted;
}

function parseFunction(
  value: unknown,
  location: string,
  names: Map<string, WireToolName>,
  namespace?: string,
): InboundResult<ToolDefinition> {
  const name = readString(value, ["name"]);
  const schema = readPath(value, ["parameters"]);

  if (readString(value, ["type"]) !== "function" || name === undefined || !isRecord(schema)) {
    const rejected = rejectInput(`${location} must be a function with name and parameters`);

    return rejected;
  }

  const canonicalName = namespace === undefined ? name : `${namespace}__${name}`;
  const wireName: WireToolName = namespace === undefined ? { name } : { name, namespace };

  if (names.has(canonicalName)) {
    const rejected = rejectInput(`${location}.name collides with another function`);

    return rejected;
  }

  names.set(canonicalName, wireName);
  const accepted: InboundResult<ToolDefinition> = {
    isOk: true,
    value: {
      name: canonicalName,
      description: readString(value, ["description"]),
      inputSchema: schema,
    },
  };

  return accepted;
}

export { createResponsesStream, formatResponses } from "./inbound.responses.format.ts";
export type { ParsedResponses };
export { parseResponses };
