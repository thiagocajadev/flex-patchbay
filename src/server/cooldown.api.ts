import { type Context, Hono } from "hono";
import { composeFailure, composeSuccess } from "./api.envelope.ts";
import type { CooldownTarget, CooldownTracker } from "./fallback.policy.ts";
import { readBody } from "./settings.api.ts";

const ACTION_END = "cooldowns.end";
const STATUS_BAD_REQUEST = 400;

// why: the model travels in the body because model ids hold slashes, which a path parameter would split
function createCooldownApi(cooldowns: CooldownTracker): Hono {
  const api = new Hono();

  api.post("/api/cooldowns/end", (context) => endCooldown(context, cooldowns));

  return api;
}

async function endCooldown(context: Context, cooldowns: CooldownTracker): Promise<Response> {
  const target = readCooldownTarget(await readBody(context));

  if (target === undefined) {
    const invalid = composeFailure(ACTION_END, context.req.path, {
      status: STATUS_BAD_REQUEST,
      code: "INVALID_INPUT",
      title: "The rest was not ended",
      detail: "provider must be a non-empty string, and model, when present, a non-empty string",
    });

    return invalid;
  }

  cooldowns.end(target);
  const ended = composeSuccess(ACTION_END, { cooldowns: cooldowns.list() });

  return ended;
}

function readCooldownTarget(
  body: Awaited<ReturnType<typeof readBody>>,
): CooldownTarget | undefined {
  const provider = body.isOk ? body.value.provider : undefined;
  const model = body.isOk ? body.value.model : undefined;
  const isProviderValid = typeof provider === "string" && provider.trim() !== "";
  const isModelValid = model === undefined || (typeof model === "string" && model.trim() !== "");

  if (!isProviderValid || !isModelValid) {
    return undefined;
  }

  const target: CooldownTarget = model === undefined ? { provider } : { provider, model };

  return target;
}

export { createCooldownApi };
