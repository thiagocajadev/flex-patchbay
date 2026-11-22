import type {
  ConversationRequest,
  ImageSource,
  ReasoningRequest,
} from "./conversation.contract.ts";

type InboundError = {
  code: "INVALID_INPUT" | "UNSUPPORTED_FEATURE";
  status: 400;
  detail: string;
};

type InboundResult<Value> = { isOk: true; value: Value } | { isOk: false; error: InboundError };

type ParsedConversation = { request: ConversationRequest; displayModel: string };

const DATA_URL = /^data:([^;,]+);base64,(.+)$/s;

function rejectInput(
  detail: string,
  code: InboundError["code"] = "INVALID_INPUT",
): InboundResult<never> {
  const rejected: InboundResult<never> = { isOk: false, error: { code, status: 400, detail } };

  return rejected;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  const isObject = typeof value === "object" && value !== null && !Array.isArray(value);

  return isObject;
}

function readRequiredText(value: unknown, name: string): InboundResult<string> {
  if (typeof value !== "string" || value.trim() === "") {
    const rejected = rejectInput(`${name} must be a non-empty string`);

    return rejected;
  }

  const accepted: InboundResult<string> = { isOk: true, value };

  return accepted;
}

// why: "none" turns reasoning off and "minimal" is the lowest level, so neither may fall to "high"
function readEffort(value: unknown): ReasoningRequest | undefined {
  if (typeof value !== "string" || value === "none") {
    const disabled = undefined;

    return disabled;
  }

  const effort =
    value === "minimal" || value === "low" ? "low" : value === "medium" ? "medium" : "high";
  const reasoning: ReasoningRequest = { effort };

  return reasoning;
}

function parseArguments(value: string): unknown {
  if (value.trim() === "") {
    const empty = {};

    return empty;
  }

  try {
    const parsed: unknown = JSON.parse(value);

    return parsed;
  } catch {
    return undefined;
  }
}

function readImageUrl(url: string): ImageSource {
  const embedded = DATA_URL.exec(url);
  const source: ImageSource =
    embedded?.[1] !== undefined && embedded[2] !== undefined
      ? { kind: "base64", mediaType: embedded[1], data: embedded[2] }
      : { kind: "url", url };

  return source;
}

function sse(name: string, payload: Record<string, unknown>): string {
  const encoded = `event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`;

  return encoded;
}

export type { InboundError, InboundResult, ParsedConversation };
export { isRecord, parseArguments, readEffort, readImageUrl, readRequiredText, rejectInput, sse };
