import type { ConversationRequest, StreamEvent } from "./conversation.contract.ts";
import type { Provider } from "./provider.registry.ts";
import type { StreamEntry, UpstreamCall, UpstreamTransport } from "./upstream.contract.ts";

type RecordedRequest = { url: string; init: RequestInit };

type FakeTransport = UpstreamTransport & { requests: RecordedRequest[] };

const TEST_KEY = "sk-test-9fKq2LmZx81RtYbV0wPd";

function sseBody(...events: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        controller.enqueue(encoder.encode(event));
      }

      controller.close();
    },
  });

  return body;
}

function dataLines(...payloads: unknown[]): string[] {
  const lines = payloads.map((payload) =>
    typeof payload === "string" ? `data: ${payload}\n\n` : `data: ${JSON.stringify(payload)}\n\n`,
  );

  return lines;
}

type NamedEvent = { type: string } & Record<string, unknown>;

function namedEvents(...events: NamedEvent[]): string[] {
  const lines = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);

  return lines;
}

function createFakeTransport(answer: () => Response | Promise<Response>): FakeTransport {
  const requests: RecordedRequest[] = [];

  const transport: FakeTransport = {
    requests,
    fetch: async (input, init) => {
      requests.push({ url: String(input), init: init ?? {} });

      return answer();
    },
  };

  return transport;
}

function streamResponse(...chunks: string[]): Response {
  const response = new Response(sseBody(...chunks), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });

  return response;
}

function jsonResponse(status: number, body: unknown): Response {
  const response = new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

  return response;
}

function createCall(provider: Provider, request: Partial<ConversationRequest> = {}): UpstreamCall {
  const call: UpstreamCall = {
    provider,
    connection: { baseUrl: provider.baseUrl, apiKey: TEST_KEY },
    request: {
      model: provider.models[0] ?? "model",
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      stream: true,
      ...request,
    },
    signal: new AbortController().signal,
  };

  return call;
}

async function collectEntries(events: AsyncIterable<StreamEntry>): Promise<StreamEntry[]> {
  const entries: StreamEntry[] = [];

  for await (const entry of events) {
    entries.push(entry);
  }

  return entries;
}

function eventsOf(entries: readonly StreamEntry[]): StreamEvent[] {
  const events = entries.flatMap((entry) => (entry.isOk ? [entry.event] : []));

  return events;
}

function sentBody(transport: FakeTransport, position = 0): Record<string, unknown> {
  const body = JSON.parse(String(transport.requests[position]?.init.body)) as Record<
    string,
    unknown
  >;

  return body;
}

function sentHeaders(transport: FakeTransport, position = 0): Record<string, string> {
  const headers = (transport.requests[position]?.init.headers ?? {}) as Record<string, string>;

  return headers;
}

export type { FakeTransport };
export {
  collectEntries,
  createCall,
  createFakeTransport,
  dataLines,
  eventsOf,
  jsonResponse,
  namedEvents,
  sentBody,
  sentHeaders,
  sseBody,
  streamResponse,
  TEST_KEY,
};
