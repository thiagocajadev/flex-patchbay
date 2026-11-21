import type { UpstreamError, UpstreamTransport } from "./upstream.contract.ts";
import {
  type FailureContext,
  failureFromResponse,
  failureFromTransport,
} from "./upstream.failure.ts";

type UpstreamRequest = { url: string; init: RequestInit; signal: AbortSignal };

type ResponseResult = { isOk: true; response: Response } | ({ isOk: false } & UpstreamError);

const STATUS_OK = 200;

async function requestUpstream(
  request: UpstreamRequest,
  transport: UpstreamTransport,
  context: FailureContext,
): Promise<ResponseResult> {
  const sent = await sendRequest(request, transport, context);

  if (!sent.isOk || sent.response.status === STATUS_OK) {
    return sent;
  }

  const failed: ResponseResult = {
    isOk: false,
    ...(await failureFromResponse(sent.response, context)),
  };

  return failed;
}

async function sendRequest(
  request: UpstreamRequest,
  transport: UpstreamTransport,
  context: FailureContext,
): Promise<ResponseResult> {
  try {
    const response = await transport.fetch(request.url, {
      ...request.init,
      signal: request.signal,
    });
    const answered: ResponseResult = { isOk: true, response };

    return answered;
  } catch (error) {
    const failed: ResponseResult = {
      isOk: false,
      ...failureFromTransport(error, request.signal, context),
    };

    return failed;
  }
}

function joinUrl(baseUrl: string, path: string): string {
  const url = `${baseUrl.replace(/\/+$/, "")}${path}`;

  return url;
}

export type { ResponseResult, UpstreamRequest };
export { joinUrl, requestUpstream };
