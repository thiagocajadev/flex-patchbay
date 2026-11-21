import type { ConversationRequest, StreamEvent } from "./conversation.contract.ts";
import type { UpstreamFailure } from "./fallback.policy.ts";
import type { Connection, Provider } from "./provider.registry.ts";

type UpstreamCall = {
  provider: Provider;
  connection: Connection;
  request: ConversationRequest;
  signal: AbortSignal;
};

// why: detail reaches logs and the settings page, so it never carries a key (context.md, Decisions)
type UpstreamError = { failure: UpstreamFailure; detail: string };

type StreamEntry = { isOk: true; event: StreamEvent } | ({ isOk: false } & UpstreamError);

type UpstreamResult =
  | { isOk: true; events: AsyncIterable<StreamEntry> }
  | ({ isOk: false } & UpstreamError);

type UpstreamTransport = { fetch: typeof fetch };

type UpstreamClient = (call: UpstreamCall, transport: UpstreamTransport) => Promise<UpstreamResult>;

export type {
  StreamEntry,
  UpstreamCall,
  UpstreamClient,
  UpstreamError,
  UpstreamResult,
  UpstreamTransport,
};
