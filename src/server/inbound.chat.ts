import type { Message } from "./conversation.contract.ts";
import { parseChatMessage } from "./inbound.chat.content.ts";
import { parseChatToolChoice, parseChatTools } from "./inbound.chat.fields.ts";
import {
  type InboundResult,
  isRecord,
  type ParsedConversation,
  readEffort,
  readRequiredText,
  rejectInput,
} from "./inbound.contract.ts";

function parseChatCompletion(body: unknown): InboundResult<ParsedConversation> {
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
  const systemParts: string[] = [];

  for (const [index, value] of body.messages.entries()) {
    const parsed = parseChatMessage(value, index);

    if (!parsed.isOk) {
      return parsed;
    }

    if (typeof parsed.value === "string") {
      systemParts.push(parsed.value);
    } else {
      messages.push(parsed.value);
    }
  }

  const tools = parseChatTools(body.tools);
  const toolChoice = parseChatToolChoice(body.tool_choice);

  if (!tools.isOk) {
    return tools;
  }

  if (!toolChoice.isOk) {
    return toolChoice;
  }

  const tokenLimit = body.max_completion_tokens ?? body.max_tokens;

  if (
    tokenLimit !== undefined &&
    (!Number.isSafeInteger(tokenLimit) || (tokenLimit as number) <= 0)
  ) {
    const rejected = rejectInput("max_completion_tokens or max_tokens must be a positive integer");

    return rejected;
  }

  if (
    body.stop !== undefined &&
    typeof body.stop !== "string" &&
    (!Array.isArray(body.stop) || !body.stop.every((value) => typeof value === "string"))
  ) {
    const rejected = rejectInput("stop must be text or an array of strings");

    return rejected;
  }

  const reasoning = readEffort(body.reasoning_effort);
  const request: ParsedConversation = {
    displayModel: model.value,
    request: {
      model: model.value,
      messages,
      stream: body.stream === true,
      ...(systemParts.length === 0 ? {} : { system: systemParts.join("\n\n") }),
      ...(tools.value === undefined ? {} : { tools: tools.value }),
      ...(toolChoice.value === undefined ? {} : { toolChoice: toolChoice.value }),
      ...(typeof tokenLimit === "number" ? { maxOutputTokens: tokenLimit } : {}),
      ...(typeof body.temperature === "number" ? { temperature: body.temperature } : {}),
      ...(typeof body.top_p === "number" ? { topP: body.top_p } : {}),
      ...(reasoning === undefined ? {} : { reasoning }),
      ...(typeof body.stop === "string"
        ? { stopSequences: [body.stop] }
        : Array.isArray(body.stop)
          ? {
              stopSequences: body.stop.filter(
                (value): value is string => typeof value === "string",
              ),
            }
          : {}),
    },
  };
  const accepted: InboundResult<ParsedConversation> = { isOk: true, value: request };

  return accepted;
}

export { createChatStream, formatChatCompletion } from "./inbound.chat.format.ts";
export { parseChatCompletion };
