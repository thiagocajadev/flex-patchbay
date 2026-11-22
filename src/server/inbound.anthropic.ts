import type { Message } from "./conversation.contract.ts";
import { parseMessage } from "./inbound.anthropic.content.ts";
import {
  parseSystem,
  parseToolChoice,
  parseTools,
  readThinking,
} from "./inbound.anthropic.fields.ts";
import {
  type InboundResult,
  isRecord,
  type ParsedConversation,
  readRequiredText,
  rejectInput,
} from "./inbound.contract.ts";

const DEFAULT_TOKENS = 16_384;

function parseAnthropicMessages(body: unknown): InboundResult<ParsedConversation> {
  if (!isRecord(body)) {
    const rejected = rejectInput("request body must be an object");

    return rejected;
  }

  const model = readRequiredText(body.model, "model");

  if (!model.isOk) {
    return model;
  }

  if (!Array.isArray(body.messages)) {
    const rejected = rejectInput("messages must be an array");

    return rejected;
  }

  const messages: Message[] = [];

  for (const [index, value] of body.messages.entries()) {
    const parsed = parseMessage(value, index);

    if (!parsed.isOk) {
      return parsed;
    }

    messages.push(parsed.value);
  }

  const system = parseSystem(body.system);
  const tools = parseTools(body.tools);
  const toolChoice = parseToolChoice(body.tool_choice);

  if (!system.isOk) {
    return system;
  }

  if (!tools.isOk) {
    return tools;
  }

  if (!toolChoice.isOk) {
    return toolChoice;
  }

  if (
    body.max_tokens !== undefined &&
    (!Number.isSafeInteger(body.max_tokens) || (body.max_tokens as number) <= 0)
  ) {
    const rejected = rejectInput("max_tokens must be a positive integer");

    return rejected;
  }

  if (
    body.stop_sequences !== undefined &&
    (!Array.isArray(body.stop_sequences) ||
      !body.stop_sequences.every((value) => typeof value === "string"))
  ) {
    const rejected = rejectInput("stop_sequences must be an array of strings");

    return rejected;
  }

  const reasoning = readThinking(body);
  const request: ParsedConversation = {
    displayModel: model.value,
    request: {
      model: model.value,
      messages,
      stream: body.stream === true,
      maxOutputTokens: typeof body.max_tokens === "number" ? body.max_tokens : DEFAULT_TOKENS,
      ...(system.value === undefined ? {} : { system: system.value }),
      ...(tools.value === undefined ? {} : { tools: tools.value }),
      ...(toolChoice.value === undefined ? {} : { toolChoice: toolChoice.value }),
      ...(Array.isArray(body.stop_sequences)
        ? { stopSequences: body.stop_sequences as string[] }
        : {}),
      ...(reasoning === undefined ? {} : { reasoning }),
    },
  };
  const accepted: InboundResult<ParsedConversation> = { isOk: true, value: request };

  return accepted;
}

export { createAnthropicStream, formatAnthropicResponse } from "./inbound.anthropic.format.ts";
export { parseAnthropicMessages };
