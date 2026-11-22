import type { ConversationRequest } from "./conversation.contract.ts";
import type { ParsedConversation } from "./inbound.contract.ts";
import { readNumber } from "./json.read.ts";
import type { ResolvedEntry } from "./route.resolve.ts";
import { buildMessagesBody } from "./upstream.anthropic.body.ts";
import { ANTHROPIC_VERSION } from "./upstream.anthropic.ts";
import type { UpstreamTransport } from "./upstream.contract.ts";
import { joinUrl, requestUpstream } from "./upstream.post.ts";

type TokenCount = { inputTokens: number; isEstimate: boolean };

type CountContext = {
  conversation: ParsedConversation;
  entry: ResolvedEntry;
  transport: UpstreamTransport;
  signal: AbortSignal;
};

const COUNT_PATH = "/v1/messages/count_tokens";
const COUNT_FIELDS = ["model", "system", "messages", "tools", "tool_choice", "thinking"];
const APPROXIMATE_CHARACTERS_PER_TOKEN = 4;
const IMAGE_TOKENS = 1_600;

async function countAnthropicTokens(context: CountContext): Promise<TokenCount> {
  const estimate: TokenCount = {
    inputTokens: estimateTokens(context.conversation.request),
    isEstimate: true,
  };

  if (context.entry.protocol !== "anthropic-messages") {
    return estimate;
  }

  const body = buildMessagesBody({ ...context.conversation.request, model: context.entry.model });
  const countBody = Object.fromEntries(
    Object.entries(body).filter(([field]) => COUNT_FIELDS.includes(field)),
  );
  const response = await requestUpstream(
    {
      url: joinUrl(context.entry.baseUrl, COUNT_PATH),
      init: {
        method: "POST",
        headers: {
          "x-api-key": context.entry.apiKey,
          "anthropic-version": ANTHROPIC_VERSION,
          "content-type": "application/json",
        },
        body: JSON.stringify(countBody),
      },
      signal: context.signal,
    },
    context.transport,
    { providerLabel: context.entry.provider, secrets: [context.entry.apiKey] },
  );

  if (!response.isOk) {
    return estimate;
  }

  const answer: unknown = await response.response.json().catch(() => undefined);
  const inputTokens = readNumber(answer, ["input_tokens"]);
  const counted: TokenCount =
    inputTokens === undefined || !Number.isFinite(inputTokens) || inputTokens < 0
      ? estimate
      : { inputTokens, isEstimate: false };

  return counted;
}

// why: no shared count endpoint exists off Anthropic; docs/wire-contracts.md, Token counting, documents the rule
function estimateTokens(request: ConversationRequest): number {
  let images = 0;
  const countable = { system: request.system, messages: request.messages, tools: request.tools };
  const text = JSON.stringify(countable, (_field, value: unknown) => {
    const isImage =
      typeof value === "object" && value !== null && (value as { type?: unknown }).type === "image";

    if (isImage) {
      images += 1;
    }

    const measured = isImage ? undefined : value;

    return measured;
  });
  const estimate =
    Math.ceil(text.length / APPROXIMATE_CHARACTERS_PER_TOKEN) + images * IMAGE_TOKENS;

  return estimate;
}

function formatTokenCount(count: TokenCount): { input_tokens: number } {
  const formatted = { input_tokens: count.inputTokens };

  return formatted;
}

export type { CountContext, TokenCount };
export { countAnthropicTokens, formatTokenCount };
