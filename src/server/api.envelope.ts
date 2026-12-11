import { randomUUID } from "node:crypto";
import { formatSettingsError, type SettingsError } from "./settings.contract.ts";

type ApiErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "UNAVAILABLE"
  | "INTERNAL";

type ApiIssue = { field: string | undefined; line?: number; reason: string; fix: string };

type ApiProblem = {
  status: number;
  code: ApiErrorCode;
  title: string;
  detail: string;
  errors?: ApiIssue[];
};

type SuccessEnvelope<Payload> = {
  ok: true;
  meta: { action: string; traceId: string };
  data: Payload;
};

type ErrorEnvelope = {
  ok: false;
  meta: { action: string; traceId: string; timestamp: string };
  error: {
    type: string;
    title: string;
    status: number;
    detail: string;
    instance: string;
    code: ApiErrorCode;
    errors?: ApiIssue[];
  };
};

const STATUS_OK = 200;

function composeSuccess<Payload>(
  action: string,
  payload: Payload,
  status: number = STATUS_OK,
): Response {
  const envelope: SuccessEnvelope<Payload> = {
    ok: true,
    meta: { action, traceId: randomUUID() },
    data: payload,
  };
  const response = Response.json(envelope, { status });

  return response;
}

function composeFailure(action: string, instance: string, problem: ApiProblem): Response {
  const envelope: ErrorEnvelope = {
    ok: false,
    meta: { action, traceId: randomUUID(), timestamp: new Date().toISOString() },
    error: {
      type: `/problems/${problem.code.toLowerCase().replaceAll("_", "-")}`,
      title: problem.title,
      status: problem.status,
      detail: problem.detail,
      instance,
      code: problem.code,
      errors: problem.errors,
    },
  };
  const response = Response.json(envelope, { status: problem.status });

  return response;
}

function describeSettingsIssue(
  error: SettingsError,
  status: number,
  code: ApiErrorCode,
): ApiProblem {
  const problem: ApiProblem = {
    status,
    code,
    title: code === "INVALID_INPUT" ? "The settings were not saved" : "The settings cannot be read",
    detail: formatSettingsError(error),
    errors: [{ field: error.key, line: error.line, reason: error.reason, fix: error.fix }],
  };

  return problem;
}

export type { ApiErrorCode, ApiIssue, ApiProblem, ErrorEnvelope, SuccessEnvelope };
export { composeFailure, composeSuccess, describeSettingsIssue };
