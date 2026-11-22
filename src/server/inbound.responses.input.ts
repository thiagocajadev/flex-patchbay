import type {
  AssistantPart,
  Message,
  ReasoningPart,
  RedactedReasoningPart,
  ToolChoice,
  UserPart,
} from "./conversation.contract.ts";
import {
  type InboundResult,
  isRecord,
  parseArguments,
  readImageUrl,
  rejectInput,
} from "./inbound.contract.ts";
import { readPath, readString } from "./json.read.ts";

type WireToolName = { name: string; namespace?: string };
type ToolNames = ReadonlyMap<string, WireToolName>;

// why: Codex replays encrypted_content verbatim, so it carries Anthropic thinking signatures across turns
const CARRIER_PREFIX = "flex-patchbay.reasoning.v1.";

function parseResponsesInput(
  value: unknown,
  names: ToolNames,
): InboundResult<{ messages: Message[]; instructions: string[] }> {
  if (typeof value === "string") {
    const accepted: InboundResult<{ messages: Message[]; instructions: string[] }> = {
      isOk: true,
      value: {
        messages: [{ role: "user", content: [{ type: "text", text: value }] }],
        instructions: [],
      },
    };

    return accepted;
  }

  if (!Array.isArray(value)) {
    const rejected = rejectInput("input must be text or an array");

    return rejected;
  }

  const messages: Message[] = [];
  const instructions: string[] = [];

  for (const [index, entry] of value.entries()) {
    const parsed = parseInputEntry(entry, index, names);

    if (!parsed.isOk) {
      return parsed;
    }

    if (typeof parsed.value === "string") {
      instructions.push(parsed.value);
    } else if (parsed.value !== undefined) {
      appendMessage(messages, parsed.value);
    }
  }

  const accepted: InboundResult<{ messages: Message[]; instructions: string[] }> = {
    isOk: true,
    value: { messages, instructions },
  };

  return accepted;
}

function parseInputEntry(
  value: unknown,
  index: number,
  names: ToolNames,
): InboundResult<Message | string | undefined> {
  if (!isRecord(value)) {
    const rejected = rejectInput(`input[${index}] must be an object`);

    return rejected;
  }

  if (value.type === "reasoning") {
    const carried =
      typeof value.encrypted_content === "string"
        ? readReasoningCarrier(value.encrypted_content)
        : undefined;
    const replayed: InboundResult<Message | undefined> = {
      isOk: true,
      value: carried === undefined ? undefined : { role: "assistant", content: [carried] },
    };

    return replayed;
  }

  if (value.type === "function_call_output" && typeof value.call_id === "string") {
    const text = typeof value.output === "string" ? value.output : JSON.stringify(value.output);
    const message: Message = {
      role: "user",
      content: [
        {
          type: "tool_result",
          toolCallId: value.call_id,
          content: [{ type: "text", text }],
          isError: false,
        },
      ],
    };
    const accepted: InboundResult<Message> = { isOk: true, value: message };

    return accepted;
  }

  if (
    value.type === "function_call" &&
    typeof value.call_id === "string" &&
    typeof value.name === "string" &&
    typeof value.arguments === "string"
  ) {
    const parsed = parseArguments(value.arguments);

    if (!isRecord(parsed)) {
      const rejected = rejectInput(`input[${index}].arguments must be a JSON object`);

      return rejected;
    }

    const name = findToolName(
      names,
      value.name,
      typeof value.namespace === "string" ? value.namespace : undefined,
    );
    const message: Message = {
      role: "assistant",
      content: [{ type: "tool_call", id: value.call_id, name, input: parsed }],
    };
    const accepted: InboundResult<Message> = { isOk: true, value: message };

    return accepted;
  }

  if (value.role === "developer" || value.role === "system") {
    const text = parseInputText(value.content);

    return text;
  }

  if (value.role === "user" || value.role === "assistant") {
    const parts = parseInputContent(value.content, `input[${index}].content`);

    if (!parts.isOk) {
      return parts;
    }

    if (value.role === "assistant" && parts.value.some((part) => part.type !== "text")) {
      const rejected = rejectInput(
        `input[${index}] assistant content cannot include images`,
        "UNSUPPORTED_FEATURE",
      );

      return rejected;
    }

    const message: Message =
      value.role === "assistant"
        ? {
            role: "assistant",
            content: parts.value.filter(
              (part): part is { type: "text"; text: string } => part.type === "text",
            ),
          }
        : { role: "user", content: parts.value };
    const accepted: InboundResult<Message> = { isOk: true, value: message };

    return accepted;
  }

  const rejected = rejectInput(`input[${index}] has an unsupported type`, "UNSUPPORTED_FEATURE");

  return rejected;
}

function parseInputText(value: unknown): InboundResult<string> {
  if (typeof value === "string") {
    const accepted: InboundResult<string> = { isOk: true, value };

    return accepted;
  }

  if (Array.isArray(value) && value.every((part) => typeof readPath(part, ["text"]) === "string")) {
    const accepted: InboundResult<string> = {
      isOk: true,
      value: value.map((part) => readString(part, ["text"])).join("\n\n"),
    };

    return accepted;
  }

  const rejected = rejectInput("instruction content must be text");

  return rejected;
}

function parseInputContent(value: unknown, location: string): InboundResult<UserPart[]> {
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
    const type = readString(part, ["type"]);
    const text = readString(part, ["text"]);

    if ((type === "input_text" || type === "output_text") && text !== undefined) {
      parts.push({ type: "text", text });
      continue;
    }

    const url = readString(part, ["image_url"]);

    if (type === "input_image" && url !== undefined) {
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

// why: OpenAI-compatible upstreams need parallel calls in one assistant message, answered right after
function appendMessage(messages: Message[], message: Message): void {
  const previous = messages.at(-1);
  const canMerge =
    previous !== undefined &&
    previous.role === message.role &&
    (message.role === "assistant" || (isToolResults(previous) && isToolResults(message)));

  if (!canMerge) {
    messages.push(message);
    return;
  }

  messages[messages.length - 1] = {
    role: message.role,
    content: [...previous.content, ...message.content],
  } as Message;
}

function isToolResults(message: Message): boolean {
  const hasOnlyResults = message.content.every((part) => part.type === "tool_result");

  return hasOnlyResults;
}

function findToolName(names: ToolNames, name: string, namespace: string | undefined): string {
  const found = [...names.entries()].find(
    ([, wire]) => wire.name === name && wire.namespace === namespace,
  );
  const canonical = found?.[0] ?? name;

  return canonical;
}

function readWireToolName(names: ToolNames, canonical: string): WireToolName {
  const wire = names.get(canonical) ?? { name: canonical };

  return wire;
}

function writeReasoningCarrier(part: AssistantPart): string | undefined {
  const payload =
    part.type === "reasoning" &&
    part.origin === "anthropic-messages" &&
    part.signature !== undefined
      ? { text: part.text, signature: part.signature }
      : part.type === "redacted_reasoning" && part.origin === "anthropic-messages"
        ? { data: part.data }
        : undefined;
  const carrier =
    payload === undefined
      ? undefined
      : `${CARRIER_PREFIX}${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;

  return carrier;
}

function readReasoningCarrier(value: string): ReasoningPart | RedactedReasoningPart | undefined {
  if (!value.startsWith(CARRIER_PREFIX)) {
    const foreign = undefined;

    return foreign;
  }

  const payload: unknown = parseArguments(
    Buffer.from(value.slice(CARRIER_PREFIX.length), "base64url").toString("utf8"),
  );
  const text = readString(payload, ["text"]);
  const signature = readString(payload, ["signature"]);
  const data = readString(payload, ["data"]);
  const part: ReasoningPart | RedactedReasoningPart | undefined =
    text !== undefined && signature !== undefined
      ? { type: "reasoning", text, signature, origin: "anthropic-messages" }
      : data !== undefined
        ? { type: "redacted_reasoning", data, origin: "anthropic-messages" }
        : undefined;

  return part;
}

function parseResponsesToolChoice(
  value: unknown,
  names: ToolNames,
): InboundResult<ToolChoice | undefined> {
  if (value === undefined || value === "auto" || value === "none" || value === "required") {
    const accepted: InboundResult<ToolChoice | undefined> = { isOk: true, value };

    return accepted;
  }

  const name = readString(value, ["name"]);

  if (readString(value, ["type"]) === "function" && name !== undefined) {
    const canonicalName = findToolName(names, name, readString(value, ["namespace"]));
    const accepted: InboundResult<ToolChoice> = { isOk: true, value: { name: canonicalName } };

    return accepted;
  }

  const rejected = rejectInput("tool_choice is unsupported", "UNSUPPORTED_FEATURE");

  return rejected;
}

export type { ToolNames, WireToolName };
export { parseResponsesInput, parseResponsesToolChoice, readWireToolName, writeReasoningCarrier };
