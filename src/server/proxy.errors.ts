import type { InboundProtocol } from "./conversation.contract.ts";
import type { FallbackFailure } from "./fallback.engine.ts";
import { classifyFailure } from "./fallback.policy.ts";
import type { InboundError } from "./inbound.contract.ts";
import type { RouteFailure } from "./route.resolve.ts";
import { formatSettingsError, type SettingsError } from "./settings.contract.ts";

type ProxyProblemCode =
  | "INVALID_INPUT"
  | "UNSUPPORTED_FEATURE"
  | "MODEL_NOT_ROUTED"
  | "PROVIDER_NOT_SET_UP"
  | "ROUTE_COOLING_DOWN"
  | "SETTINGS_INVALID"
  | "UPSTREAM_RATE_LIMITED"
  | "UPSTREAM_FAILED"
  | "UNAVAILABLE"
  | "CANCELLED";

type ProxyProblem = {
  status: number;
  code: ProxyProblemCode;
  message: string;
  retryAfterSeconds?: number;
  isFixedBySettings?: boolean;
};

const STATUS_BAD_REQUEST = 400;
const STATUS_NOT_FOUND = 404;
const STATUS_TOO_MANY_REQUESTS = 429;
const STATUS_CLIENT_CLOSED = 499;
const STATUS_BAD_GATEWAY = 502;
const STATUS_UNAVAILABLE = 503;
const MILLISECONDS_PER_SECOND = 1000;

const ANTHROPIC_ERROR_TYPES: ReadonlyMap<number, string> = new Map([
  [STATUS_BAD_REQUEST, "invalid_request_error"],
  [STATUS_NOT_FOUND, "not_found_error"],
  [STATUS_TOO_MANY_REQUESTS, "rate_limit_error"],
  [STATUS_UNAVAILABLE, "overloaded_error"],
]);
const OPENAI_ERROR_TYPES: ReadonlyMap<number, string> = new Map([
  [STATUS_BAD_REQUEST, "invalid_request_error"],
  [STATUS_NOT_FOUND, "invalid_request_error"],
  [STATUS_TOO_MANY_REQUESTS, "rate_limit_error"],
]);

function describeInboundProblem(error: InboundError): ProxyProblem {
  const problem: ProxyProblem = {
    status: STATUS_BAD_REQUEST,
    code: error.code,
    message: error.detail,
  };

  return problem;
}

function describeRouteProblem(failure: RouteFailure, now: number): ProxyProblem {
  const message = `${failure.reason}. Fix: ${failure.fix}`;

  if (failure.kind === "no_route") {
    const notRouted: ProxyProblem = { status: STATUS_NOT_FOUND, code: "MODEL_NOT_ROUTED", message };

    return notRouted;
  }

  if (failure.kind === "not_set_up") {
    const notSetUp: ProxyProblem = {
      status: STATUS_UNAVAILABLE,
      code: "PROVIDER_NOT_SET_UP",
      isFixedBySettings: true,
      message,
    };

    return notSetUp;
  }

  const firstEnd = Math.min(...(failure.coolingEntries ?? []).map((entry) => entry.endsAt));
  const cooling: ProxyProblem = {
    status: STATUS_TOO_MANY_REQUESTS,
    code: "ROUTE_COOLING_DOWN",
    message,
    retryAfterSeconds: Math.max(1, Math.ceil((firstEnd - now) / MILLISECONDS_PER_SECOND)),
  };

  return cooling;
}

function describeSettingsProblem(error: SettingsError): ProxyProblem {
  const problem: ProxyProblem = {
    status: STATUS_UNAVAILABLE,
    code: "SETTINGS_INVALID",
    isFixedBySettings: true,
    message: formatSettingsError(error),
  };

  return problem;
}

function describeFallbackProblem(failure: FallbackFailure): ProxyProblem {
  if (failure.kind === "unavailable") {
    const unavailable: ProxyProblem = {
      status: STATUS_UNAVAILABLE,
      code: "UNAVAILABLE",
      message: failure.detail,
    };

    return unavailable;
  }

  const failureClass = classifyFailure(failure.error.failure);
  const message = `every provider of the route failed; the last one said: ${failure.error.detail}`;

  if (failureClass === "cancelled") {
    const cancelled: ProxyProblem = {
      status: STATUS_CLIENT_CLOSED,
      code: "CANCELLED",
      message: failure.error.detail,
    };

    return cancelled;
  }

  if (failureClass === "rate_limited") {
    const limited: ProxyProblem = {
      status: STATUS_TOO_MANY_REQUESTS,
      code: "UPSTREAM_RATE_LIMITED",
      message,
    };

    return limited;
  }

  const failed: ProxyProblem = { status: STATUS_BAD_GATEWAY, code: "UPSTREAM_FAILED", message };

  return failed;
}

// why: each harness parses errors in its own protocol's envelope (docs/wire-contracts.md)
function formatProblemBody(
  protocol: InboundProtocol,
  problem: ProxyProblem,
): Record<string, unknown> {
  if (protocol === "anthropic-messages") {
    const anthropicBody = {
      type: "error",
      error: {
        type: problem.isFixedBySettings
          ? "api_error"
          : (ANTHROPIC_ERROR_TYPES.get(problem.status) ?? "api_error"),
        message: problem.message,
      },
    };

    return anthropicBody;
  }

  const openAiBody = {
    error: {
      message: problem.message,
      type: OPENAI_ERROR_TYPES.get(problem.status) ?? "server_error",
      code: problem.code.toLowerCase(),
      param: null,
    },
  };

  return openAiBody;
}

function composeProblemResponse(protocol: InboundProtocol, problem: ProxyProblem): Response {
  const headers: Record<string, string> = { "content-type": "application/json" };

  // why: Claude Code reads x-should-retry; a 503 only a settings change can fix should not spend its retries (docs/wire-contracts.md)
  if (problem.isFixedBySettings) {
    headers["x-should-retry"] = "false";
  }

  if (problem.retryAfterSeconds !== undefined) {
    headers["retry-after"] = String(problem.retryAfterSeconds);
  }

  const response = new Response(JSON.stringify(formatProblemBody(protocol, problem)), {
    status: problem.status,
    headers,
  });

  return response;
}

export type { ProxyProblem, ProxyProblemCode };
export {
  composeProblemResponse,
  describeFallbackProblem,
  describeInboundProblem,
  describeRouteProblem,
  describeSettingsProblem,
  formatProblemBody,
};
