import type {
  AssistantPart,
  ConversationRequest,
  ImagePart,
  Message,
  TextPart,
  ToolChoice,
  UserPart,
} from "./conversation.contract.ts";

type MessagesBlock = Record<string, unknown>;

type MessagesMessage = { role: "user" | "assistant" | "system"; content: MessagesBlock[] };

type MessagesBody = Record<string, unknown>;

// why: max_tokens is required by the API, and the 5.x models allow up to 128K output
const DEFAULT_MAX_OUTPUT_TOKENS = 16_384;
const ANTHROPIC_PROTOCOL = "anthropic-messages";

// why: version 2026-10-21 refuses temperature and top_p, so the body never carries them
function buildMessagesBody(request: ConversationRequest): MessagesBody {
  const candidates: MessagesBody = {
    model: request.model,
    max_tokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
    system: request.system === undefined || request.system === "" ? undefined : request.system,
    messages: request.messages.map((message) => mapMessage(message)),
    tools: request.tools?.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    })),
    tool_choice: request.toolChoice === undefined ? undefined : mapToolChoice(request.toolChoice),
    stop_sequences: request.stopSequences,
    thinking:
      request.reasoning === undefined || !canReplayThinking(request.messages)
        ? undefined
        : { type: "adaptive", display: "summarized" },
    output_config:
      request.reasoning?.effort === undefined ? undefined : { effort: request.reasoning.effort },
    stream: true,
  };
  const body = Object.fromEntries(
    Object.entries(candidates).filter(([, value]) => value !== undefined),
  );

  return body;
}

function mapToolChoice(choice: ToolChoice): MessagesBlock {
  if (typeof choice !== "string") {
    const named: MessagesBlock = { type: "tool", name: choice.name };

    return named;
  }

  const forcedType = choice === "required" ? "any" : choice;
  const mapped: MessagesBlock = { type: forcedType };

  return mapped;
}

function mapMessage(message: Message): MessagesMessage {
  if (message.role === "assistant") {
    const assistant: MessagesMessage = {
      role: "assistant",
      content: message.content.flatMap((part) => mapAssistantPart(part)),
    };

    return assistant;
  }

  if (message.role === "system") {
    const system: MessagesMessage = {
      role: "system",
      content: message.content.map((part) => ({ type: "text", text: part.text })),
    };

    return system;
  }

  const user: MessagesMessage = { role: "user", content: mapUserParts(message.content) };

  return user;
}

// why: tool_result blocks must open the user content, ahead of any text or image
function mapUserParts(parts: readonly UserPart[]): MessagesBlock[] {
  const toolResults = parts.filter((part) => part.type === "tool_result");
  const others = parts.filter((part) => part.type !== "tool_result");
  const blocks = [...toolResults, ...others].flatMap((part) => mapUserPart(part));

  return blocks;
}

function mapUserPart(part: UserPart): MessagesBlock[] {
  if (part.type !== "tool_result") {
    const media = mapMediaPart(part);

    return media;
  }

  const toolResult: MessagesBlock = {
    type: "tool_result",
    tool_use_id: part.toolCallId,
    content: part.content.flatMap((inner) => mapMediaPart(inner)),
    is_error: part.isError,
  };

  const blocks = [toolResult];

  return blocks;
}

// why: the API rejects an empty text block
function mapMediaPart(part: TextPart | ImagePart): MessagesBlock[] {
  if (part.type === "text") {
    const text: MessagesBlock[] = part.text === "" ? [] : [{ type: "text", text: part.text }];

    return text;
  }

  const source =
    part.source.kind === "url"
      ? { type: "url", url: part.source.url }
      : { type: "base64", media_type: part.source.mediaType, data: part.source.data };
  const image: MessagesBlock[] = [{ type: "image", source }];

  return image;
}

// why: with thinking on, the API refuses a tool turn whose signed thinking was lost on another protocol
function canReplayThinking(messages: Message[]): boolean {
  const lastAssistant = messages.findLast((message) => message.role === "assistant");
  const hasToolCall = lastAssistant?.content.some((part) => part.type === "tool_call") ?? false;
  const hasSignedThinking =
    lastAssistant?.content.some((part) => mapAssistantPart(part).some(isThinkingBlock)) ?? false;
  const isReplayable = !hasToolCall || hasSignedThinking;

  return isReplayable;
}

function isThinkingBlock(block: MessagesBlock): boolean {
  const isThinking = block.type === "thinking" || block.type === "redacted_thinking";

  return isThinking;
}

// why: a thinking block goes back only unmodified and signed by Anthropic, so others are dropped
function mapAssistantPart(part: AssistantPart): MessagesBlock[] {
  if (part.type === "tool_call") {
    const toolUse: MessagesBlock[] = [
      { type: "tool_use", id: part.id, name: part.name, input: part.input },
    ];

    return toolUse;
  }

  if (part.type === "text") {
    const text = mapMediaPart(part);

    return text;
  }

  if (part.type === "redacted_reasoning") {
    const isReplayable = part.origin === ANTHROPIC_PROTOCOL;
    const redacted: MessagesBlock[] = isReplayable
      ? [{ type: "redacted_thinking", data: part.data }]
      : [];

    return redacted;
  }

  const isReplayable = part.origin === ANTHROPIC_PROTOCOL && part.signature !== undefined;
  const thinking: MessagesBlock[] = isReplayable
    ? [{ type: "thinking", thinking: part.text, signature: part.signature }]
    : [];

  return thinking;
}

export type { MessagesBody };
export { buildMessagesBody, DEFAULT_MAX_OUTPUT_TOKENS };
