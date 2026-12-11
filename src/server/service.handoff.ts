import type { PageSessionRecord } from "./access.page.ts";
import { isRecord } from "./inbound.contract.ts";

type HandoffMessage = { kind: "handoff"; sessions: PageSessionRecord[] };

// why: the successor's side of the IPC channel launchService opens; tests pass a fake
type HandoffChannel = {
  send: (message: unknown) => void;
  on: (event: "message", listener: (message: unknown) => void) => unknown;
  off: (event: "message", listener: (message: unknown) => void) => unknown;
};

const HANDOFF_REQUEST = { kind: "handoff-request" } as const;
const HANDOFF_WAIT_MS = 5000;

function composeHandoff(sessions: readonly PageSessionRecord[]): HandoffMessage {
  const message: HandoffMessage = { kind: "handoff", sessions: [...sessions] };

  return message;
}

function isHandoffRequest(message: unknown): boolean {
  const isRequest = isRecord(message) && message.kind === HANDOFF_REQUEST.kind;

  return isRequest;
}

// why: the sessions travel over the IPC channel between this process and its successor alone, never in argv, the environment or a URL, which other local users or a log could read (SPEC)
function requestHandoff(
  channel: HandoffChannel,
  waitMs: number = HANDOFF_WAIT_MS,
): Promise<PageSessionRecord[]> {
  const received = new Promise<PageSessionRecord[]>((resolve) => {
    const finish = (sessions: PageSessionRecord[]) => {
      clearTimeout(timer);
      channel.off("message", listen);
      resolve(sessions);
    };
    const listen = (message: unknown) => {
      const sessions = readHandoff(message);

      if (sessions !== undefined) {
        finish(sessions);
      }
    };
    const timer = setTimeout(() => finish([]), waitMs);

    channel.on("message", listen);
    channel.send(HANDOFF_REQUEST);
  });

  return received;
}

function readHandoff(message: unknown): PageSessionRecord[] | undefined {
  if (!isRecord(message) || message.kind !== "handoff" || !Array.isArray(message.sessions)) {
    return undefined;
  }

  const sessions = message.sessions.filter(isSessionRecord);

  return sessions;
}

function isSessionRecord(value: unknown): value is PageSessionRecord {
  const isShaped =
    isRecord(value) &&
    typeof value.sessionId === "string" &&
    Number.isFinite(value.createdAt) &&
    Number.isFinite(value.seenAt);

  return isShaped;
}

export type { HandoffChannel, HandoffMessage };
export { composeHandoff, HANDOFF_WAIT_MS, isHandoffRequest, readHandoff, requestHandoff };
