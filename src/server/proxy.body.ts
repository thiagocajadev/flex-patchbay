import type { Context } from "hono";
import type { InboundResult } from "./inbound.contract.ts";
import { readPath, readString } from "./json.read.ts";

type RequestedTurn = { model: string; isStream: boolean };

// why: a harness model name is short; a longer one from a token holder is cut so a Status row stays small
const MAX_RECORDED_MODEL = 200;

// why: a body the parser refuses may still name its model, which is what the user looks for on the Status screen
function readRequestedTurn(body: unknown): RequestedTurn {
  const turn: RequestedTurn = {
    model: (readString(body, ["model"]) ?? "").slice(0, MAX_RECORDED_MODEL),
    isStream: readPath(body, ["stream"]) === true,
  };

  return turn;
}

async function readJsonBody(context: Context): Promise<InboundResult<unknown>> {
  const text = await context.req.text();

  try {
    const parsed: InboundResult<unknown> = { isOk: true, value: JSON.parse(text) };

    return parsed;
  } catch {
    const invalid: InboundResult<unknown> = {
      isOk: false,
      error: { code: "INVALID_INPUT", status: 400, detail: "the request body is not valid JSON" },
    };

    return invalid;
  }
}

export type { RequestedTurn };
export { readJsonBody, readRequestedTurn };
