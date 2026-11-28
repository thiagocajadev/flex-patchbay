type InboundProtocol = "anthropic-messages" | "openai-chat" | "openai-responses";

type UpstreamProtocol = "anthropic-messages" | "openai-chat" | "openai-responses";

type WireProtocol = InboundProtocol | UpstreamProtocol;

type TextPart = { type: "text"; text: string };

type ImageSource =
  | { kind: "base64"; mediaType: string; data: string }
  | { kind: "url"; url: string };

type ImagePart = { type: "image"; source: ImageSource };

// why: a signature is only valid on the protocol that issued it, so adapters drop it elsewhere
type ReasoningPart = { type: "reasoning"; text: string; signature?: string; origin: WireProtocol };

type RedactedReasoningPart = { type: "redacted_reasoning"; data: string; origin: WireProtocol };

type ToolCallPart = { type: "tool_call"; id: string; name: string; input: Record<string, unknown> };

type ToolResultPart = {
  type: "tool_result";
  toolCallId: string;
  content: (TextPart | ImagePart)[];
  isError: boolean;
};

type UserPart = TextPart | ImagePart | ToolResultPart;

type AssistantPart = TextPart | ReasoningPart | RedactedReasoningPart | ToolCallPart;

type ContentPart = UserPart | AssistantPart;

// why: Anthropic accepts a system message inside messages (Claude Code 2.1.283 sends one), and it crosses in place so the top-level system never changes between turns
type Message =
  | { role: "user"; content: UserPart[] }
  | { role: "assistant"; content: AssistantPart[] }
  | { role: "system"; content: TextPart[] };

type ToolDefinition = { name: string; description?: string; inputSchema: Record<string, unknown> };

type ToolChoice = "auto" | "none" | "required" | { name: string };

type ReasoningRequest = { effort?: "low" | "medium" | "high"; budgetTokens?: number };

type ConversationRequest = {
  model: string;
  system?: string;
  messages: Message[];
  tools?: ToolDefinition[];
  toolChoice?: ToolChoice;
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
  stopSequences?: string[];
  reasoning?: ReasoningRequest;
  stream: boolean;
};

type StopReason = "end_turn" | "max_tokens" | "tool_use" | "stop_sequence" | "refusal";

type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
};

type ConversationResponse = {
  id: string;
  model: string;
  content: AssistantPart[];
  stopReason: StopReason;
  usage: Usage;
};

type StreamEvent =
  | { type: "message_start"; id: string; model: string; protocol: UpstreamProtocol; usage?: Usage }
  | { type: "text_delta"; index: number; text: string }
  | { type: "reasoning_delta"; index: number; text: string; signature?: string }
  | { type: "redacted_reasoning"; index: number; data: string }
  | { type: "tool_call_start"; index: number; id: string; name: string }
  | { type: "tool_call_delta"; index: number; inputJson: string }
  | { type: "part_end"; index: number }
  | { type: "message_end"; stopReason: StopReason; usage: Usage };

export type {
  AssistantPart,
  ContentPart,
  ConversationRequest,
  ConversationResponse,
  ImagePart,
  ImageSource,
  InboundProtocol,
  Message,
  ReasoningPart,
  ReasoningRequest,
  RedactedReasoningPart,
  StopReason,
  StreamEvent,
  TextPart,
  ToolCallPart,
  ToolChoice,
  ToolDefinition,
  ToolResultPart,
  UpstreamProtocol,
  Usage,
  UserPart,
  WireProtocol,
};
