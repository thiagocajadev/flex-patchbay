import type { InboundProtocol } from "./conversation.contract.ts";
import type { AttemptOutcome } from "./fallback.engine.ts";
import { classifyFailure, type FailureClass } from "./fallback.policy.ts";

type AttemptRecord = {
  provider: string;
  model: string;
  isAnswered: boolean;
  reason?: FailureClass;
  detail?: string;
};

type RequestRecord = {
  id: number;
  startedAt: string;
  durationMs: number | undefined;
  protocol: InboundProtocol;
  requestedModel: string;
  isStream: boolean;
  status: number | undefined;
  answeredBy: { provider: string; model: string } | undefined;
  attempts: AttemptRecord[];
  detail: string | undefined;
};

type RequestStart = { protocol: InboundProtocol; requestedModel: string; isStream: boolean };

type RequestTrace = {
  recordAttempt: (outcome: AttemptOutcome) => void;
  finish: (ending: { status: number; detail?: string }) => void;
};

type StatusRecorder = {
  begin: (start: RequestStart) => RequestTrace;
  list: () => RequestRecord[];
  countActive: () => number;
};

const DEFAULT_CAPACITY = 100;
const MAX_RECORDED_DETAIL = 2000;

// why: records hold only routing facts; prompt content never enters them (Epic 5 SPEC)
function createStatusRecorder(
  clock: () => number = Date.now,
  capacity = DEFAULT_CAPACITY,
): StatusRecorder {
  const records: RequestRecord[] = [];
  let nextId = 1;
  // why: an update waits for no request in flight, and a record can leave the capped list before it ends, so the count is kept apart from the records
  let activeCount = 0;

  const begin = (start: RequestStart) => {
    const startedAt = clock();
    const record: RequestRecord = {
      id: nextId,
      startedAt: new Date(startedAt).toISOString(),
      durationMs: undefined,
      protocol: start.protocol,
      requestedModel: start.requestedModel,
      isStream: start.isStream,
      status: undefined,
      answeredBy: undefined,
      attempts: [],
      detail: undefined,
    };

    nextId += 1;
    activeCount += 1;
    records.unshift(record);
    records.splice(capacity);
    let isFinished = false;

    const trace: RequestTrace = {
      recordAttempt: (outcome) => {
        record.attempts.push(describeAttempt(outcome));

        if (outcome.isAnswered) {
          record.answeredBy = { provider: outcome.provider, model: outcome.model };
        }
      },
      finish: (ending) => {
        if (!isFinished) {
          isFinished = true;
          activeCount -= 1;
        }

        record.status = ending.status;
        record.detail = capDetail(ending.detail);
        record.durationMs = clock() - startedAt;
      },
    };

    return trace;
  };

  const list = () => {
    const copies = records.map((record) => structuredClone(record));

    return copies;
  };

  const countActive = () => activeCount;
  const recorder: StatusRecorder = { begin, list, countActive };

  return recorder;
}

function describeAttempt(outcome: AttemptOutcome): AttemptRecord {
  if (outcome.isAnswered) {
    const answered: AttemptRecord = {
      provider: outcome.provider,
      model: outcome.model,
      isAnswered: true,
    };

    return answered;
  }

  const failed: AttemptRecord = {
    provider: outcome.provider,
    model: outcome.model,
    isAnswered: false,
    reason: classifyFailure(outcome.failure),
    detail: capDetail(outcome.detail),
  };

  return failed;
}

// why: a chain failure names every provider, so its text is bounded before it is kept in memory and served
function capDetail(detail: string | undefined): string | undefined {
  const capped =
    detail === undefined || detail.length <= MAX_RECORDED_DETAIL
      ? detail
      : `${detail.slice(0, MAX_RECORDED_DETAIL)}…`;

  return capped;
}

export type { AttemptRecord, RequestRecord, RequestStart, RequestTrace, StatusRecorder };
export { createStatusRecorder };
