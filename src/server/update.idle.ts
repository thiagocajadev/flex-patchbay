// why: a request that never ends must not hold an update forever; past this the switch goes ahead and the log says so
const IDLE_LIMIT_MINUTES = 30;
const IDLE_LIMIT_MS = IDLE_LIMIT_MINUTES * 60_000;
const IDLE_POLL_MS = 1000;

// why: false once the limit passes with requests still in flight, so the caller can log that it went ahead
async function waitForIdle(countInFlight: () => number): Promise<boolean> {
  const deadline = Date.now() + IDLE_LIMIT_MS;

  while (countInFlight() > 0) {
    if (Date.now() >= deadline) {
      return false;
    }

    await new Promise((resolve) => setTimeout(resolve, IDLE_POLL_MS));
  }

  return true;
}

export { IDLE_LIMIT_MINUTES, waitForIdle };
