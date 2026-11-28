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

type ResponsesContent =
  | { type: "input_text"; text: string }
  | { type: "input_image"; image_url: string }
  | { type: "output_text"; text: string };

type ResponsesInputEntry =
  | { role: "system" | "user" | "assistant"; content: ResponsesContent[] }
  | { type: "function_call"; call_id: string; name: string; arguments: string }
  | { type: "function_call_output"; call_id: string; output: string };

type ResponsesToolChoice = "auto" | "none" | "required" | { type: "function"; name: string };

type ResponsesBody = Record<string, unknown>;

const TOOL_ERROR_PREFIX = "Error: ";
const TEXT_SEPARATOR = "\n\n";
// why: the summary is the reasoning a client can show (Codex does; Claude Code drops a non-Anthropic one); the reasoning itself stays with OpenAI, since store is false and nothing carries it to the next turn (feat SPEC, decisions 1 and 2)
const REASONING_SUMMARY = "auto";

// why: stop, temperature and top_p are left out, since OpenAI's reasoning models refuse them (docs/wire-contracts.md)
function buildResponsesBody(request: ConversationRequest): ResponsesBody {
  const effort = request.reasoning?.effort;
  const candidates: ResponsesBody = {
    model: request.model,
    instructions: request.system === "" ? undefined : request.system,
    input: request.messages.flatMap((message) => mapMessage(message)),
    tools: request.tools?.map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
      strict: false,
    })),
    tool_choice: request.toolChoice === undefined ? undefined : mapToolChoice(request.toolChoice),
    max_output_tokens: request.maxOutputTokens,
    reasoning: effort === undefined ? undefined : { effort, summary: REASONING_SUMMARY },
    stream: true,
    store: false,
  };
  const body = Object.fromEntries(
    Object.entries(candidates).filter(([, value]) => value !== undefined),
  );

  return body;
}

function mapMessage(message: Message): ResponsesInputEntry[] {
  if (message.role === "assistant") {
    const assistant = mapAssistantMessage(message.content);

    return assistant;
  }

  if (message.role === "system") {
    const text = message.content.map((part) => part.text).join(TEXT_SEPARATOR);
    const system: ResponsesInputEntry[] = [
      { role: "system", content: [{ type: "input_text", text }] },
    ];

    return system;
  }

  const user = mapUserMessage(message.content);

  return user;
}

// why: the parts keep their order, text and calls interleaved; a function_call goes without its upstream id, which would make OpenAI ask for the reasoning entry that came with it
function mapAssistantMessage(parts: readonly AssistantPart[]): ResponsesInputEntry[] {
  const entries: ResponsesInputEntry[] = [];

  for (const part of parts) {
    if (part.type === "tool_call") {
      entries.push({
        type: "function_call",
        call_id: part.id,
        name: part.name,
        arguments: JSON.stringify(part.input),
      });
    } else if (part.type === "text" && part.text !== "") {
      entries.push({ role: "assistant", content: [{ type: "output_text", text: part.text }] });
    }
  }

  return entries;
}

// why: a function_call_output holds text only, so images a tool returned follow it in a user entry
function mapUserMessage(parts: readonly UserPart[]): ResponsesInputEntry[] {
  const toolResults = parts.filter((part): part is ToolResultPart => part.type === "tool_result");
  const outputEntries: ResponsesInputEntry[] = toolResults.map((result) => ({
    type: "function_call_output",
    call_id: result.toolCallId,
    output: describeToolResult(result),
  }));
  const toolImages = toolResults.flatMap((result) =>
    result.content.filter((part): part is ImagePart => part.type === "image"),
  );
  const ownParts = parts.filter(
    (part): part is TextPart | ImagePart => part.type === "text" || part.type === "image",
  );
  const userParts = [...toolImages, ...ownParts];
  const userEntries: ResponsesInputEntry[] =
    userParts.length === 0 ? [] : [{ role: "user", content: userParts.map(mapUserContent) }];
  const entries = [...outputEntries, ...userEntries];

  return entries;
}

function describeToolResult(result: ToolResultPart): string {
  const text = result.content
    .filter((part): part is TextPart => part.type === "text")
    .map((part) => part.text)
    .join(TEXT_SEPARATOR);
  const described = result.isError ? `${TOOL_ERROR_PREFIX}${text}` : text;

  return described;
}

function mapUserContent(part: TextPart | ImagePart): ResponsesContent {
  const content: ResponsesContent =
    part.type === "text"
      ? { type: "input_text", text: part.text }
      : { type: "input_image", image_url: imageUrl(part.source) };

  return content;
}

function imageUrl(source: ImageSource): string {
  const url = source.kind === "url" ? source.url : `data:${source.mediaType};base64,${source.data}`;

  return url;
}

function mapToolChoice(choice: ToolChoice): ResponsesToolChoice {
  if (typeof choice === "string") {
    return choice;
  }

  const named: ResponsesToolChoice = { type: "function", name: choice.name };

  return named;
}

export type { ResponsesBody, ResponsesInputEntry };
export { buildResponsesBody };
