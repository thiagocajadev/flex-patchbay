import type {
  AssistantPart,
  ConversationRequest,
  ImagePart,
  ImageSource,
  Message,
  TextPart,
  ToolChoice,
  ToolResultPart,
  UserPart,
} from "./conversation.contract.ts";

type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

type ChatToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ChatContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

type ChatToolChoice =
  | "auto"
  | "none"
  | "required"
  | { type: "function"; function: { name: string } };

type ChatBody = Record<string, unknown>;

type ChatDialect = {
  sendsUsageOption: boolean;
  tokenLimitField: "max_tokens" | "max_completion_tokens";
  sendsStop: boolean;
};

const TOOL_ERROR_PREFIX = "Error: ";
const TEXT_SEPARATOR = "\n\n";

// why: NVIDIA's Ultra schema rejects unknown fields, stream_options included (docs/wire-contracts.md)
const PRESETS_WITHOUT_USAGE_OPTION: ReadonlySet<string> = new Set(["nvidia-nim"]);
// why: OpenAI deprecated max_tokens for max_completion_tokens, which its reasoning models require; Azure's v1 route follows OpenAI (developers.openai.com/api/reference)
const PRESETS_WITH_COMPLETION_TOKENS: ReadonlySet<string> = new Set(["openai", "azure-openai"]);
// why: xAI's reasoning models answer 400 to stop on Chat Completions, and every model in its preset reasons (docs.x.ai/docs/guides/reasoning)
const PRESETS_WITHOUT_STOP: ReadonlySet<string> = new Set(["xai"]);

function buildChatBody(request: ConversationRequest, providerId: string): ChatBody {
  const dialect: ChatDialect = {
    sendsUsageOption: !PRESETS_WITHOUT_USAGE_OPTION.has(providerId),
    tokenLimitField: PRESETS_WITH_COMPLETION_TOKENS.has(providerId)
      ? "max_completion_tokens"
      : "max_tokens",
    sendsStop: !PRESETS_WITHOUT_STOP.has(providerId),
  };
  const body: ChatBody = {
    model: request.model,
    messages: buildChatMessages(request),
    stream: true,
    ...optionalFields(request, dialect),
  };

  if (dialect.sendsUsageOption) {
    body.stream_options = { include_usage: true };
  }

  return body;
}

function optionalFields(request: ConversationRequest, dialect: ChatDialect): ChatBody {
  const candidates: ChatBody = {
    [dialect.tokenLimitField]: request.maxOutputTokens,
    temperature: request.temperature,
    top_p: request.topP,
    stop: dialect.sendsStop ? request.stopSequences : undefined,
    reasoning_effort: request.reasoning?.effort,
    tools: request.tools?.map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
    })),
    tool_choice: request.toolChoice === undefined ? undefined : mapToolChoice(request.toolChoice),
  };
  const present = Object.fromEntries(
    Object.entries(candidates).filter(([, value]) => value !== undefined),
  );

  return present;
}

function mapToolChoice(choice: ToolChoice): ChatToolChoice {
  if (typeof choice === "string") {
    return choice;
  }

  const named: ChatToolChoice = { type: "function", function: { name: choice.name } };

  return named;
}

function buildChatMessages(request: ConversationRequest): ChatMessage[] {
  const system: ChatMessage[] =
    request.system === undefined || request.system === ""
      ? []
      : [{ role: "system", content: request.system }];
  const conversation = request.messages.flatMap((message) => mapMessage(message));
  const messages = [...system, ...conversation];

  return messages;
}

function mapMessage(message: Message): ChatMessage[] {
  if (message.role === "assistant") {
    const assistant = [mapAssistantMessage(message.content)];

    return assistant;
  }

  if (message.role === "system") {
    const system: ChatMessage[] = [
      { role: "system", content: message.content.map((part) => part.text).join(TEXT_SEPARATOR) },
    ];

    return system;
  }

  const userMessages = mapUserMessage(message.content);

  return userMessages;
}

function mapAssistantMessage(parts: readonly AssistantPart[]): ChatMessage {
  const texts = parts.filter((part): part is TextPart => part.type === "text");
  const toolCalls: ChatToolCall[] = parts.flatMap((part) =>
    part.type === "tool_call"
      ? [
          {
            id: part.id,
            type: "function",
            function: { name: part.name, arguments: JSON.stringify(part.input) },
          },
        ]
      : [],
  );
  const content = texts.length === 0 ? null : texts.map((part) => part.text).join(TEXT_SEPARATOR);
  const assistant: ChatMessage =
    toolCalls.length === 0
      ? { role: "assistant", content }
      : { role: "assistant", content, tool_calls: toolCalls };

  return assistant;
}

// why: tool messages must follow the assistant tool calls directly, and their content is text only
function mapUserMessage(parts: readonly UserPart[]): ChatMessage[] {
  const toolResults = parts.filter((part): part is ToolResultPart => part.type === "tool_result");
  const toolMessages: ChatMessage[] = toolResults.map((result) => ({
    role: "tool",
    tool_call_id: result.toolCallId,
    content: describeToolResult(result),
  }));
  const toolImages = toolResults.flatMap((result) =>
    result.content.filter((part): part is ImagePart => part.type === "image"),
  );
  const ownParts = parts.filter(
    (part): part is TextPart | ImagePart => part.type === "text" || part.type === "image",
  );
  const userParts = [...toolImages, ...ownParts];
  const userMessages: ChatMessage[] =
    userParts.length === 0 ? [] : [{ role: "user", content: mapUserContent(userParts) }];
  const messages = [...toolMessages, ...userMessages];

  return messages;
}

function describeToolResult(result: ToolResultPart): string {
  const text = result.content
    .filter((part): part is TextPart => part.type === "text")
    .map((part) => part.text)
    .join(TEXT_SEPARATOR);
  const described = result.isError ? `${TOOL_ERROR_PREFIX}${text}` : text;

  return described;
}

// why: NVIDIA's Ultra accepts only string content, so text-only messages stay a string
function mapUserContent(parts: readonly (TextPart | ImagePart)[]): string | ChatContentPart[] {
  const hasImage = parts.some((part) => part.type === "image");

  if (!hasImage) {
    const text = parts.map((part) => (part.type === "text" ? part.text : "")).join(TEXT_SEPARATOR);

    return text;
  }

  const contentParts: ChatContentPart[] = parts.map((part) =>
    part.type === "text"
      ? { type: "text", text: part.text }
      : { type: "image_url", image_url: { url: imageUrl(part.source) } },
  );

  return contentParts;
}

function imageUrl(source: ImageSource): string {
  const url = source.kind === "url" ? source.url : `data:${source.mediaType};base64,${source.data}`;

  return url;
}

export type { ChatBody, ChatMessage };
export { buildChatBody };
