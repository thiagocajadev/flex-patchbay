import { describe, expect, it } from "vitest";
import {
  type FailureContext,
  failureFromResponse,
  failureFromStreamError,
  failureFromTransport,
} from "./upstream.failure.ts";

const SAMPLE_KEY = "gsk_9fKq2LmZx81RtYbV0wPd";
const CONTEXT: FailureContext = { providerLabel: "Z.ai", secrets: [SAMPLE_KEY] };

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  const response = new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

  return response;
}

describe("failureFromResponse", () => {
  it("keeps the status and the Retry-After header of a rate limit", async () => {
    const response = jsonResponse(
      429,
      { error: { message: "Rate limit reached", type: "tokens" } },
      { "retry-after": "7" },
    );

    const expected = { kind: "http", status: 429, retryAfter: "7" };
    const actual = await failureFromResponse(response, CONTEXT);

    expect(actual.failure).toEqual(expected);
  });

  it("reads OpenRouter's daily free-model cap as a quota of the account", async () => {
    const resetsAt = Date.parse("2026-11-28T00:00:00Z");
    const response = jsonResponse(
      429,
      { error: { code: 429, message: "Rate limit exceeded: free-models-per-day" } },
      {
        "x-ratelimit-limit": "50",
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(resetsAt),
      },
    );

    const expected = { kind: "http", status: 429, quota: { isDaily: true, resetsAt } };
    const actual = await failureFromResponse(response, CONTEXT);

    expect(actual.failure).toEqual(expected);
  });

  it.each([
    [
      "OpenAI's 429 with no credits left, as seen on 2026-11-28",
      429,
      {
        error: {
          message:
            "You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.",
        },
      },
    ],
    [
      "OpenAI's 429 insufficient_quota code",
      429,
      {
        error: {
          message: "You exceeded your current quota, please check your plan and billing details.",
          type: "insufficient_quota",
          code: "insufficient_quota",
        },
      },
    ],
    [
      "Anthropic's 400 with a credit balance too low, as seen on 2026-11-28",
      400,
      {
        type: "error",
        error: {
          type: "invalid_request_error",
          message:
            "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
        },
      },
    ],
  ])("reads %s as 402, an account out of credit", async (_, status, body) => {
    const response = jsonResponse(status, body);

    const expected = { kind: "http", status: 402 };
    const actual = await failureFromResponse(response, CONTEXT);

    expect(actual.failure).toEqual(expected);
  });

  it.each([
    [
      "Gemini's free-tier 429, worded like a quota",
      429,
      {
        error: {
          code: 429,
          message:
            "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits.",
          status: "RESOURCE_EXHAUSTED",
        },
      },
    ],
    [
      "an ordinary 400",
      400,
      { type: "error", error: { type: "invalid_request_error", message: "max_tokens: too large" } },
    ],
  ])("keeps %s at its own status", async (_, status, body) => {
    const response = jsonResponse(status, body);

    const expectedStatus = status;
    const actual = await failureFromResponse(response, CONTEXT);
    const actualStatus = actual.failure.kind === "http" ? actual.failure.status : undefined;

    expect(actualStatus).toBe(expectedStatus);
  });

  it("leaves another provider's per-model daily limit to the model", async () => {
    const response = jsonResponse(429, {
      error: {
        message: "Quota exceeded for requests per day per model",
        status: "RESOURCE_EXHAUSTED",
      },
    });

    const expected = { kind: "http", status: 429 };
    const actual = await failureFromResponse(response, CONTEXT);

    expect(actual.failure).toEqual(expected);
  });

  it("leaves a rate limit with requests left, or a reset that is not a time, to the model", async () => {
    const withRequestsLeft = jsonResponse(
      429,
      { error: { message: "Rate limit exceeded" } },
      { "x-ratelimit-remaining": "3", "x-ratelimit-reset": "1795824000000" },
    );
    const withDuration = jsonResponse(
      429,
      { error: { message: "Rate limit reached" } },
      { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "7.66s" },
    );

    const expected = { kind: "http", status: 429 };
    const actualLeft = await failureFromResponse(withRequestsLeft, CONTEXT);
    const actualDuration = await failureFromResponse(withDuration, CONTEXT);

    expect(actualLeft.failure).toEqual(expected);
    expect(actualDuration.failure).toEqual(expected);
  });

  it("names the provider and the message in the detail", async () => {
    const response = jsonResponse(401, {
      error: { message: "Invalid API Key", type: "invalid_request_error", code: "invalid_api_key" },
    });

    const expected = "Z.ai: HTTP 401: Invalid API Key";
    const actual = await failureFromResponse(response, CONTEXT);

    expect(actual.detail).toBe(expected);
  });

  it("redacts a key the provider echoed", async () => {
    const response = jsonResponse(401, {
      error: { message: `Incorrect API key provided: ${SAMPLE_KEY.slice(0, 10)}****` },
    });

    const actual = await failureFromResponse(response, CONTEXT);
    const actualLeak = actual.detail.includes(SAMPLE_KEY.slice(0, 10));

    expect(actualLeak).toBe(false);
  });

  it("reads Google's invalid key 400 inside an array as 401", async () => {
    const response = jsonResponse(400, [
      { error: { code: 400, message: "Please pass a valid API key", status: "INVALID_ARGUMENT" } },
    ]);

    const expected = { kind: "http", status: 401 };
    const actual = await failureFromResponse(response, CONTEXT);

    expect(actual.failure).toEqual(expected);
  });

  it("reads Cloudflare's paid-plan code as a missing model", async () => {
    const response = jsonResponse(403, {
      result: null,
      success: false,
      errors: [{ code: 5035, message: "This model requires a paid plan" }],
    });

    const expected = { kind: "http", status: 404 };
    const actual = await failureFromResponse(response, CONTEXT);

    expect(actual.failure).toEqual(expected);
  });

  it("reads NVIDIA's 202 poll answer as unavailable", async () => {
    const response = new Response("", { status: 202 });

    const expected = { kind: "http", status: 503 };
    const actual = await failureFromResponse(response, CONTEXT);

    expect(actual.failure).toEqual(expected);
  });

  it("reads Mistral's top-level detail and a body that is not JSON", async () => {
    const mistral = jsonResponse(401, { detail: "Invalid API Key" });
    const gateway = new Response("<html>Bad Gateway</html>", { status: 502 });

    const expectedMistral = "Z.ai: HTTP 401: Invalid API Key";
    const expectedGateway = "Z.ai: HTTP 502: <html>Bad Gateway</html>";
    const actualMistral = (await failureFromResponse(mistral, CONTEXT)).detail;
    const actualGateway = (await failureFromResponse(gateway, CONTEXT)).detail;

    expect(actualMistral).toBe(expectedMistral);
    expect(actualGateway).toBe(expectedGateway);
  });
});

describe("failureFromTransport", () => {
  it("reads an aborted signal as cancelled", () => {
    const controller = new AbortController();

    controller.abort();

    const expected = { kind: "cancelled" };
    const actual = failureFromTransport(
      new DOMException("aborted", "AbortError"),
      controller.signal,
      CONTEXT,
    );

    expect(actual.failure).toEqual(expected);
  });

  it("reads a timeout signal as a timeout", () => {
    const signal = AbortSignal.abort(new DOMException("timed out", "TimeoutError"));

    const expected = { kind: "timeout" };
    const actual = failureFromTransport(
      new DOMException("timed out", "TimeoutError"),
      signal,
      CONTEXT,
    );

    expect(actual.failure).toEqual(expected);
  });

  it("keeps the system code of a failed connection", () => {
    const error = new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });

    const expected = { kind: "network", code: "ECONNREFUSED" };
    const actual = failureFromTransport(error, new AbortController().signal, CONTEXT);

    expect(actual.failure).toEqual(expected);
  });
});

describe("failureFromStreamError", () => {
  it("keeps the status equivalent of an error inside the stream", () => {
    const expected = { kind: "http", status: 529 };
    const actual = failureFromStreamError(529, { message: "Overloaded" }, CONTEXT);

    expect(actual.failure).toEqual(expected);
  });
});
