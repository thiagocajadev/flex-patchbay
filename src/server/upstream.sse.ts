type SseMessage = { event: string; data: string };

type SseDraft = { event: string; dataLines: string[] };

type SseStep = { draft: SseDraft; message?: SseMessage };

type SseDrain = { draft: SseDraft; messages: SseMessage[] };

type LineSplit = { lines: string[]; rest: string };

const DEFAULT_EVENT = "message";
const LINE_BREAK = /\r\n|\r|\n/;
const CARRIAGE_RETURN = "\r";
const COMMENT_PREFIX = ":";

async function* readSseMessages(body: AsyncIterable<Uint8Array>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder();
  let pending = "";
  let draft = createDraft();

  for await (const chunk of body) {
    const split = splitCompleteLines(`${pending}${decoder.decode(chunk, { stream: true })}`);
    const drained = drainLines(draft, split.lines);

    pending = split.rest;
    draft = drained.draft;
    yield* drained.messages;
  }

  // why: some providers close the body without the blank line that ends the last event
  const tailLines = [...`${pending}${decoder.decode()}`.split(LINE_BREAK), ""];

  yield* drainLines(draft, tailLines).messages;
}

function splitCompleteLines(text: string): LineSplit {
  // why: a chunk may end between the CR and the LF of one CRLF, so a trailing CR waits
  const endsWithCarriageReturn = text.endsWith(CARRIAGE_RETURN);
  const settled = endsWithCarriageReturn ? text.slice(0, -1) : text;
  const segments = settled.split(LINE_BREAK);
  const lastSegment = segments.pop() ?? "";
  const rest = endsWithCarriageReturn ? `${lastSegment}${CARRIAGE_RETURN}` : lastSegment;
  const split: LineSplit = { lines: segments, rest };

  return split;
}

function drainLines(draft: SseDraft, lines: readonly string[]): SseDrain {
  const messages: SseMessage[] = [];
  let current = draft;

  for (const line of lines) {
    const step = applySseLine(current, line);

    current = step.draft;

    if (step.message !== undefined) {
      messages.push(step.message);
    }
  }

  const drained: SseDrain = { draft: current, messages };

  return drained;
}

function applySseLine(draft: SseDraft, line: string): SseStep {
  if (line === "") {
    const dispatched = dispatchDraft(draft);

    return dispatched;
  }

  if (line.startsWith(COMMENT_PREFIX)) {
    const unchanged: SseStep = { draft };

    return unchanged;
  }

  const colonAt = line.indexOf(":");
  const field = colonAt < 0 ? line : line.slice(0, colonAt);
  const rawValue = colonAt < 0 ? "" : line.slice(colonAt + 1);
  const value = rawValue.startsWith(" ") ? rawValue.slice(1) : rawValue;
  const step: SseStep = { draft: applyField(draft, field, value) };

  return step;
}

function applyField(draft: SseDraft, field: string, value: string): SseDraft {
  if (field === "event") {
    const withEvent: SseDraft = { ...draft, event: value };

    return withEvent;
  }

  if (field === "data") {
    const withData: SseDraft = { ...draft, dataLines: [...draft.dataLines, value] };

    return withData;
  }

  return draft;
}

function dispatchDraft(draft: SseDraft): SseStep {
  if (draft.dataLines.length === 0) {
    const reset: SseStep = { draft: createDraft() };

    return reset;
  }

  const message: SseMessage = { event: draft.event, data: draft.dataLines.join("\n") };
  const dispatched: SseStep = { draft: createDraft(), message };

  return dispatched;
}

function createDraft(): SseDraft {
  const draft: SseDraft = { event: DEFAULT_EVENT, dataLines: [] };

  return draft;
}

export type { SseMessage };
export { readSseMessages };
