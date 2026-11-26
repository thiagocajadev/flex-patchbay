import type {
  AssistantPart,
  ImagePart,
  Message,
  TextPart,
  UserPart,
} from "./conversation.contract.ts";
import { type InboundResult, isRecord, rejectInput } from "./inbound.contract.ts";

const ANTHROPIC_PROTOCOL = "anthropic-messages";
const MESSAGE_ROLES: ReadonlySet<unknown> = new Set(["user", "assistant", "system"]);

function parseMessage(value: unknown, index: number): InboundResult<Message> {
  if (!isRecord(value) || !MESSAGE_ROLES.has(value.role)) {
    const rejected = rejectInput(`messages[${index}].role must be user, assistant or system`);

    return rejected;
  }

  const content =
    typeof value.content === "string" ? [{ type: "text", text: value.content }] : value.content;

  if (!Array.isArray(content)) {
    const rejected = rejectInput(`messages[${index}].content must be text or an array`);

    return rejected;
  }

  if (value.role === "system") {
    return parseSystemMessage(content, index);
  }

  if (value.role === "user") {
    const parts: UserPart[] = [];

    for (const [position, block] of content.entries()) {
      const parsed = parseUserBlock(block, `messages[${index}].content[${position}]`);

      if (!parsed.isOk) {
        return parsed;
      }

      parts.push(parsed.value);
    }

    const accepted: InboundResult<Message> = {
      isOk: true,
      value: { role: "user", content: parts },
    };

    return accepted;
  }

  const parts: AssistantPart[] = [];

  for (const [position, block] of content.entries()) {
    const parsed = parseAssistantBlock(block, `messages[${index}].content[${position}]`);

    if (!parsed.isOk) {
      return parsed;
    }

    parts.push(parsed.value);
  }

  const accepted: InboundResult<Message> = {
    isOk: true,
    value: { role: "assistant", content: parts },
  };

  return accepted;
}

// why: the Messages reference allows only text blocks in a system message; cache_control is dropped, as it is on user text
function parseSystemMessage(content: readonly unknown[], index: number): InboundResult<Message> {
  const parts: TextPart[] = [];

  for (const [position, block] of content.entries()) {
    if (!isRecord(block) || block.type !== "text" || typeof block.text !== "string") {
      const rejected = rejectInput(
        `messages[${index}].content[${position}] must be a text block in a system message`,
      );

      return rejected;
    }

    parts.push({ type: "text", text: block.text });
  }

  const accepted: InboundResult<Message> = {
    isOk: true,
    value: { role: "system", content: parts },
  };

  return accepted;
}

function parseUserBlock(value: unknown, location: string): InboundResult<UserPart> {
  if (!isRecord(value)) {
    const rejected = rejectInput(`${location} must be an object`);

    return rejected;
  }

  if (value.type === "text" && typeof value.text === "string") {
    const accepted: InboundResult<UserPart> = {
      isOk: true,
      value: { type: "text", text: value.text },
    };

    return accepted;
  }

  if (value.type === "image") {
    const image = parseImage(value.source, location);

    return image;
  }

  if (value.type === "tool_result" && typeof value.tool_use_id === "string") {
    const raw =
      value.content === undefined
        ? []
        : typeof value.content === "string"
          ? [{ type: "text", text: value.content }]
          : value.content;

    if (!Array.isArray(raw)) {
      const rejected = rejectInput(`${location}.content must be text or an array`);

      return rejected;
    }

    const content: (ImagePart | { type: "text"; text: string })[] = [];

    for (const [index, block] of raw.entries()) {
      const parsed = parseUserBlock(block, `${location}.content[${index}]`);

      if (!parsed.isOk) {
        return parsed;
      }

      if (parsed.value.type === "tool_result") {
        const rejected = rejectInput(`${location}.content cannot contain a tool result`);

        return rejected;
      }

      content.push(parsed.value);
    }

    const accepted: InboundResult<UserPart> = {
      isOk: true,
      value: {
        type: "tool_result",
        toolCallId: value.tool_use_id,
        content,
        isError: value.is_error === true,
      },
    };

    return accepted;
  }

  const rejected = rejectInput(`${location}.type is unsupported`, "UNSUPPORTED_FEATURE");

  return rejected;
}

function parseImage(value: unknown, location: string): InboundResult<ImagePart> {
  if (!isRecord(value)) {
    const rejected = rejectInput(`${location}.source must be an object`);

    return rejected;
  }

  if (
    value.type === "base64" &&
    typeof value.media_type === "string" &&
    typeof value.data === "string"
  ) {
    const accepted: InboundResult<ImagePart> = {
      isOk: true,
      value: {
        type: "image",
        source: { kind: "base64", mediaType: value.media_type, data: value.data },
      },
    };

    return accepted;
  }

  if (value.type === "url" && typeof value.url === "string") {
    const accepted: InboundResult<ImagePart> = {
      isOk: true,
      value: { type: "image", source: { kind: "url", url: value.url } },
    };

    return accepted;
  }

  const rejected = rejectInput(
    `${location}.source has an unsupported image format`,
    "UNSUPPORTED_FEATURE",
  );

  return rejected;
}

function parseAssistantBlock(value: unknown, location: string): InboundResult<AssistantPart> {
  if (!isRecord(value)) {
    const rejected = rejectInput(`${location} must be an object`);

    return rejected;
  }

  if (value.type === "text" && typeof value.text === "string") {
    const accepted: InboundResult<AssistantPart> = {
      isOk: true,
      value: { type: "text", text: value.text },
    };

    return accepted;
  }

  if (
    value.type === "tool_use" &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    isRecord(value.input)
  ) {
    const accepted: InboundResult<AssistantPart> = {
      isOk: true,
      value: { type: "tool_call", id: value.id, name: value.name, input: value.input },
    };

    return accepted;
  }

  if (value.type === "thinking" && typeof value.thinking === "string") {
    const accepted: InboundResult<AssistantPart> = {
      isOk: true,
      value: {
        type: "reasoning",
        text: value.thinking,
        signature: typeof value.signature === "string" ? value.signature : undefined,
        origin: ANTHROPIC_PROTOCOL,
      },
    };

    return accepted;
  }

  if (value.type === "redacted_thinking" && typeof value.data === "string") {
    const accepted: InboundResult<AssistantPart> = {
      isOk: true,
      value: { type: "redacted_reasoning", data: value.data, origin: ANTHROPIC_PROTOCOL },
    };

    return accepted;
  }

  const rejected = rejectInput(`${location}.type is unsupported`, "UNSUPPORTED_FEATURE");

  return rejected;
}

export { parseMessage };
