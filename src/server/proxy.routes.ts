import { type Context, Hono } from "hono";
import type { InboundProtocol } from "./conversation.contract.ts";
import { startFallback } from "./fallback.engine.ts";
import type { AttemptTimeouts } from "./fallback.guard.ts";
import type { CooldownTracker } from "./fallback.policy.ts";
import { parseAnthropicMessages } from "./inbound.anthropic.ts";
import { parseChatCompletion } from "./inbound.chat.ts";
import type { InboundResult, ParsedConversation } from "./inbound.contract.ts";
import { type ParsedResponses, parseResponses } from "./inbound.responses.ts";
import { countAnthropicTokens, formatTokenCount } from "./inbound.tokens.ts";
import { buildProviderRegistry } from "./provider.registry.ts";
import { answerConversation } from "./proxy.answer.ts";
import {
  composeProblemResponse,
  describeInboundProblem,
  describeRouteProblem,
  describeSettingsProblem,
  type ProxyProblem,
} from "./proxy.errors.ts";
import { buildModelList } from "./proxy.models.ts";
import {
  listSkippedEntries,
  type ResolvedEntry,
  resolveRoute,
  type SkippedEntry,
} from "./route.resolve.ts";
import type { LoadedSettings, SettingsResult } from "./settings.contract.ts";
import type { StatusRecorder } from "./status.recorder.ts";
import type { UpstreamTransport } from "./upstream.contract.ts";
import type { UsageCounter } from "./usage.counter.ts";

type ProxyDependencies = {
  loadSettings: () => Promise<SettingsResult<LoadedSettings>>;
  cooldowns: CooldownTracker;
  recorder: StatusRecorder;
  transport: UpstreamTransport;
  clock?: () => number;
  heartbeatMs?: number;
  statusHoldMs?: number;
  usage?: UsageCounter;
  timeouts?: AttemptTimeouts;
};

type Prepared =
  | {
      isOk: true;
      conversation: ParsedConversation;
      parsedResponses?: ParsedResponses;
      settings: LoadedSettings;
      entries: ResolvedEntry[];
      skipped: SkippedEntry[];
    }
  | {
      isOk: false;
      response: Response;
      problem: ProxyProblem;
      conversation: ParsedConversation | undefined;
    };

const PARSERS: Readonly<
  Record<InboundProtocol, (body: unknown) => InboundResult<ParsedConversation>>
> = {
  "anthropic-messages": parseAnthropicMessages,
  "openai-chat": parseChatCompletion,
  "openai-responses": parseResponses,
};

function createProxyRoutes(dependencies: ProxyDependencies): Hono {
  const proxy = new Hono();

  proxy.post("/v1/messages", (context) =>
    relayConversation(context, "anthropic-messages", dependencies),
  );
  proxy.post("/v1/messages/count_tokens", (context) => countTokens(context, dependencies));
  proxy.post("/v1/chat/completions", (context) =>
    relayConversation(context, "openai-chat", dependencies),
  );
  proxy.post("/v1/responses", (context) =>
    relayConversation(context, "openai-responses", dependencies),
  );
  proxy.get("/v1/models", (context) => listModels(context, dependencies));

  return proxy;
}

async function relayConversation(
  context: Context,
  protocol: InboundProtocol,
  dependencies: ProxyDependencies,
): Promise<Response> {
  const prepared = await prepareConversation(context, protocol, dependencies);

  if (!prepared.isOk) {
    recordRefusal(dependencies, protocol, prepared);

    return prepared.response;
  }

  const trace = dependencies.recorder.begin({
    protocol,
    requestedModel: prepared.conversation.request.model,
    isStream: prepared.conversation.request.stream,
  });
  const registry = buildRegistry(prepared.settings);
  const cancellation = new AbortController();
  const run = startFallback({
    entries: prepared.entries,
    request: prepared.conversation.request,
    registry,
    cooldowns: dependencies.cooldowns,
    transport: dependencies.transport,
    signal: AbortSignal.any([context.req.raw.signal, cancellation.signal]),
    clock: dependencies.clock,
    onAttempt: trace.recordAttempt,
    usage: dependencies.usage,
    skipped: prepared.skipped,
    timeouts: dependencies.timeouts,
  });
  const response = await answerConversation({
    protocol,
    conversation: prepared.conversation,
    parsedResponses: prepared.parsedResponses,
    run,
    trace,
    cancel: () => cancellation.abort(),
    entries: prepared.entries,
    cooldowns: dependencies.cooldowns,
    clock: dependencies.clock,
    heartbeatMs: dependencies.heartbeatMs,
    statusHoldMs: dependencies.statusHoldMs,
  });

  return response;
}

// why: a request refused before the chain, such as a model with no route, is the failure a user most needs to see on the Status screen
function recordRefusal(
  dependencies: ProxyDependencies,
  protocol: InboundProtocol,
  refused: Extract<Prepared, { isOk: false }>,
): void {
  if (refused.conversation === undefined) {
    return;
  }

  const trace = dependencies.recorder.begin({
    protocol,
    requestedModel: refused.conversation.request.model,
    isStream: refused.conversation.request.stream,
  });

  trace.finish({ status: refused.problem.status, detail: refused.problem.message });
}

async function prepareConversation(
  context: Context,
  protocol: InboundProtocol,
  dependencies: ProxyDependencies,
): Promise<Prepared> {
  const body = await readJsonBody(context);

  if (!body.isOk) {
    return reject(protocol, describeInboundProblem(body.error));
  }

  const parsed = PARSERS[protocol](body.value);

  if (!parsed.isOk) {
    return reject(protocol, describeInboundProblem(parsed.error));
  }

  const loaded = await dependencies.loadSettings();

  if (!loaded.isOk) {
    return reject(protocol, describeSettingsProblem(loaded.error), parsed.value);
  }

  const routeRequest = {
    requestedModel: parsed.value.request.model,
    routes: loaded.value.settings.routes,
    registry: buildRegistry(loaded.value),
    keys: loaded.value.keys,
    cooldowns: dependencies.cooldowns,
  };
  const route = resolveRoute(routeRequest);

  if (!route.isOk) {
    const now = (dependencies.clock ?? Date.now)();

    return reject(protocol, describeRouteProblem(route.error, now), parsed.value);
  }

  const prepared: Prepared = {
    isOk: true,
    conversation: parsed.value,
    parsedResponses:
      protocol === "openai-responses" ? (parsed.value as ParsedResponses) : undefined,
    settings: loaded.value,
    entries: route.value,
    skipped: listSkippedEntries(routeRequest, route.value),
  };

  return prepared;
}

function reject(
  protocol: InboundProtocol,
  problem: ProxyProblem,
  conversation?: ParsedConversation,
): Prepared {
  const rejected: Prepared = {
    isOk: false,
    response: composeProblemResponse(protocol, problem),
    problem,
    conversation,
  };

  return rejected;
}

async function readJsonBody(context: Context): Promise<InboundResult<unknown>> {
  const text = await context.req.text();

  try {
    const parsed: InboundResult<unknown> = { isOk: true, value: JSON.parse(text) };

    return parsed;
  } catch {
    const invalid: InboundResult<unknown> = {
      isOk: false,
      error: { code: "INVALID_INPUT", status: 400, detail: "the request body is not valid JSON" },
    };

    return invalid;
  }
}

function buildRegistry(settings: LoadedSettings) {
  const registry = buildProviderRegistry(settings.settings.providers);

  if (!registry.isOk) {
    throw new Error(`provider ${registry.error.id} passed loading but not the registry`);
  }

  return registry.value;
}

async function countTokens(context: Context, dependencies: ProxyDependencies): Promise<Response> {
  const prepared = await prepareConversation(context, "anthropic-messages", dependencies);

  if (!prepared.isOk) {
    return prepared.response;
  }

  const [entry] = prepared.entries;

  if (entry === undefined) {
    throw new Error("a resolved route always holds at least one entry");
  }

  const count = await countAnthropicTokens({
    conversation: prepared.conversation,
    entry,
    transport: dependencies.transport,
    signal: context.req.raw.signal,
  });
  const counted = Response.json(formatTokenCount(count));

  return counted;
}

async function listModels(context: Context, dependencies: ProxyDependencies): Promise<Response> {
  const protocol: InboundProtocol =
    context.req.header("anthropic-version") === undefined ? "openai-chat" : "anthropic-messages";
  const loaded = await dependencies.loadSettings();

  if (!loaded.isOk) {
    const failed = composeProblemResponse(protocol, describeSettingsProblem(loaded.error));

    return failed;
  }

  const now = (dependencies.clock ?? Date.now)();
  const listed = Response.json(buildModelList(loaded.value.settings.routes, now));

  return listed;
}

export type { ProxyDependencies };
export { createProxyRoutes };
