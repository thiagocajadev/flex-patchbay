import type { AssistantPart, Message, UserPart } from "./conversation.contract.ts";
import {
  type InboundResult,
  isRecord,
  parseArguments,
  readImageUrl,
  rejectInput,
} from "./inbound.contract.ts";
import { readPath, readString } from "./json.read.ts";

function parseChatMessage(value: unknown, index: number): InboundResult<Message | string> {
  if (!isRecord(value)) {
    const rejected = rejectInput(`messages[${index}] must be an object`);

    return rejected;
  }

  if (value.role === "system" || value.role === "developer") {
    const content = readChatText(value.content, `messages[${index}].content`);

    return content;
  }

  if (value.role === "tool") {
    const text = readChatText(value.content, `messages[${index}].content`);

    if (typeof value.tool_call_id !== "string" || !text.isOk) {
      const rejected = rejectInput(`messages[${index}] requires tool_call_id and text content`);

      return rejected;
    }

    const message: Message = {
      role: "user",
      content: [
        {
          type: "tool_result",
          toolCallId: value.tool_call_id,
          content: [{ type: "text", text: text.value }],
          isError: false,
        },
      ],
    };
    const accepted: InboundResult<Message> = { isOk: true, value: message };

    return accepted;
  }

  if (value.role === "user") {
    const parts = parseChatContent(value.content, `messages[${index}].content`);

    if (!parts.isOk) {
      return parts;
    }

    const accepted: InboundResult<Message> = {
      isOk: true,
      value: { role: "user", content: parts.value },
    };

    return accepted;
  }

  if (value.role === "assistant") {
    const content =
      value.content === null || value.content === undefined
        ? { isOk: true as const, value: [] as UserPart[] }
        : parseChatContent(value.content, `messages[${index}].content`);

    if (!content.isOk) {
      return content;
    }

    if (content.value.some((part) => part.type !== "text")) {
      const rejected = rejectInput(
        `messages[${index}].content cannot include images in an assistant message`,
        "UNSUPPORTED_FEATURE",
      );

      return rejected;
    }

    const tools = parseChatCalls(value.tool_calls, index);

    if (!tools.isOk) {
      return tools;
    }

    const reasoning =
      typeof value.reasoning_content === "string"
        ? value.reasoning_content
        : typeof value.reasoning === "string"
          ? value.reasoning
          : undefined;
    const parts: AssistantPart[] = [
      ...(reasoning === undefined
        ? []
        : [{ type: "reasoning" as const, text: reasoning, origin: "openai-chat" as const }]),
      ...content.value.filter(
        (part): part is { type: "text"; text: string } => part.type === "text",
      ),
      ...tools.value,
    ];
    const accepted: InboundResult<Message> = {
      isOk: true,
      value: { role: "assistant", content: parts },
    };

    return accepted;
  }

  const rejected = rejectInput(`messages[${index}].role is unsupported`, "UNSUPPORTED_FEATURE");

  return rejected;
}

function parseChatContent(value: unknown, location: string): InboundResult<UserPart[]> {
  if (typeof value === "string") {
    const accepted: InboundResult<UserPart[]> = {
      isOk: true,
      value: [{ type: "text", text: value }],
    };

    return accepted;
  }

  if (!Array.isArray(value)) {
    const rejected = rejectInput(`${location} must be text or an array`);

    return rejected;
  }

  const parts: UserPart[] = [];

  for (const [index, part] of value.entries()) {
    if (readString(part, ["type"]) === "text" && typeof readPath(part, ["text"]) === "string") {
      parts.push({ type: "text", text: readString(part, ["text"]) ?? "" });
      continue;
    }

    const url = readString(part, ["image_url", "url"]);

    if (readString(part, ["type"]) === "image_url" && url !== undefined) {
      parts.push({ type: "image", source: readImageUrl(url) });
      continue;
    }

    const rejected = rejectInput(
      `${location}[${index}] has an unsupported content type`,
      "UNSUPPORTED_FEATURE",
    );

    return rejected;
  }

  const accepted: InboundResult<UserPart[]> = { isOk: true, value: parts };

  return accepted;
}

function parseChatCalls(value: unknown, messageIndex: number): InboundResult<AssistantPart[]> {
  if (value === undefined) {
    const accepted: InboundResult<AssistantPart[]> = { isOk: true, value: [] };

    return accepted;
  }

  if (!Array.isArray(value)) {
    const rejected = rejectInput(`messages[${messageIndex}].tool_calls must be an array`);

    return rejected;
  }

  const parts: AssistantPart[] = [];

  for (const [index, call] of value.entries()) {
    const id = readString(call, ["id"]);
    const name = readString(call, ["function", "name"]);
    const raw = readString(call, ["function", "arguments"]);
    const parsed: unknown = raw === undefined ? undefined : parseArguments(raw);

    if (id === undefined || name === undefined || !isRecord(parsed)) {
      const rejected = rejectInput(
        `messages[${messageIndex}].tool_calls[${index}] requires a function with JSON object arguments`,
      );

      return rejected;
    }

    parts.push({ type: "tool_call", id, name, input: parsed });
  }

  const accepted: InboundResult<AssistantPart[]> = { isOk: true, value: parts };

  return accepted;
}

function readChatText(value: unknown, location: string): InboundResult<string> {
  const isTextParts =
    Array.isArray(value) &&
    value.every(
      (part) =>
        readString(part, ["type"]) === "text" && typeof readPath(part, ["text"]) === "string",
    );

  if (typeof value !== "string" && !isTextParts) {
    const rejected = rejectInput(`${location} must be text or an array of text parts`);

    return rejected;
  }

  const text =
    typeof value === "string"
      ? value
      : (value as unknown[]).map((part) => readString(part, ["text"])).join("\n\n");
  const accepted: InboundResult<string> = { isOk: true, value: text };

  return accepted;
}

export { parseChatMessage };
