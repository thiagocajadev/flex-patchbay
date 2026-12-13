import type { PageSessionRecord } from "./access.page.ts";
import { requestHandoff } from "./service.handoff.ts";
import type { ServiceMessage } from "./service.launch.ts";

// why: a process started without its parent's IPC channel has no one to ask, and starts with no page session
function receivePageSessions(): Promise<PageSessionRecord[]> {
  if (process.send === undefined) {
    return Promise.resolve([]);
  }

  const sessions = requestHandoff({
    send: (message) => process.send?.(message),
    on: (event, listener) => process.on(event, listener),
    off: (event, listener) => process.off(event, listener),
  });

  return sessions;
}

// why: the launcher waits on this one message, then the channel is let go so the parent can exit and this process outlives it
function tellParent(message: ServiceMessage): void {
  if (process.send === undefined) {
    return;
  }

  process.send(message, () => {
    if (process.connected) {
      process.disconnect();
    }
  });
}

export { receivePageSessions, tellParent };
