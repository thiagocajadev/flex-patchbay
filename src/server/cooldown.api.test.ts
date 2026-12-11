import { describe, expect, it } from "vitest";
import { createCooldownApi } from "./cooldown.api.ts";
import { type ChainEntry, createCooldownTracker } from "./fallback.policy.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const ZAI_FLASH: ChainEntry = { provider: "zai", model: "glm-4.7-flash" };
const OPENROUTER_SLASHED: ChainEntry = {
  provider: "openrouter",
  model: "meta-llama/llama-3.3-70b-instruct:free",
};

type EndEnvelope = {
  ok: boolean;
  meta: { action: string };
  data?: { cooldowns: unknown[] };
  error?: { status: number; code: string };
};

function createResting() {
  const cooldowns = createCooldownTracker(() => NOW);

  cooldowns.coolDown(ZAI_FLASH, { scope: "provider", durationMs: 300_000 });
  cooldowns.coolDown(OPENROUTER_SLASHED, { scope: "entry", durationMs: 60_000 });

  const resting = { cooldowns, api: createCooldownApi(cooldowns) };

  return resting;
}

async function sendEnd(api: ReturnType<typeof createCooldownApi>, body: string) {
  const response = await api.request(
    new Request("http://127.0.0.1/api/cooldowns/end", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    }),
  );
  const envelope = (await response.json()) as EndEnvelope;
  const answered = { status: response.status, envelope };

  return answered;
}

describe("POST /api/cooldowns/end", () => {
  it("ends one entry's rest named by a model id with slashes and answers the list left", async () => {
    const { api } = createResting();

    const { status, envelope } = await sendEnd(
      api,
      JSON.stringify({ provider: OPENROUTER_SLASHED.provider, model: OPENROUTER_SLASHED.model }),
    );

    const expectedStatus = 200;
    const expectedList = [{ scope: "provider", provider: "zai", endsAt: NOW + 300_000 }];

    expect(status).toBe(expectedStatus);
    expect(envelope.data?.cooldowns).toEqual(expectedList);
  });

  it("ends a whole provider's rest when no model is named", async () => {
    const { api, cooldowns } = createResting();

    await sendEnd(api, JSON.stringify({ provider: "zai" }));

    const actualZai = cooldowns.cooldownEndsAt(ZAI_FLASH);

    expect(actualZai).toBeUndefined();
  });

  it("answers 200 with the list unchanged for a rest that does not exist", async () => {
    const { api } = createResting();

    const { status, envelope } = await sendEnd(api, JSON.stringify({ provider: "mistral" }));

    const expectedStatus = 200;
    const expectedCount = 2;

    expect(status).toBe(expectedStatus);
    expect(envelope.data?.cooldowns).toHaveLength(expectedCount);
  });

  it.each([
    ["no provider", "{}"],
    ["an empty provider", JSON.stringify({ provider: " " })],
    ["a provider that is not a string", JSON.stringify({ provider: 7 })],
    ["an empty model", JSON.stringify({ provider: "zai", model: "" })],
    ["a body that is not JSON", "provider=zai"],
  ])("refuses %s with 400 and ends nothing", async (_case, body) => {
    const { api, cooldowns } = createResting();

    const { status, envelope } = await sendEnd(api, body);

    const expectedStatus = 400;
    const expectedCode = "INVALID_INPUT";
    const expectedCount = 2;
    const actualCount = cooldowns.list().length;

    expect(status).toBe(expectedStatus);
    expect(envelope.error?.code).toBe(expectedCode);
    expect(actualCount).toBe(expectedCount);
  });
});
