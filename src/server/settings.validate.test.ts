import { describe, expect, it } from "vitest";
import { validateSections } from "./settings.validate.ts";

const FILE = "/home/dev/.config/flex-patchbay/settings.json";

function errorOf(parsed: Record<string, unknown>) {
  const result = validateSections(FILE, parsed);
  const error = result.isOk ? undefined : result.error;

  return error;
}

describe("validateSections", () => {
  it("drops a retired preset from providers and chains, and a route left with no entry", () => {
    const parsed = {
      providers: [{ id: "groq", allowPaid: false }],
      routes: [
        { model: "*", chain: [{ provider: "zai" }, { provider: "groq" }] },
        { model: "fast", chain: [{ provider: "groq", model: "openai/gpt-oss-20b" }] },
      ],
    };

    const expected = {
      isOk: true,
      value: { providers: [], routes: [{ model: "*", chain: [{ provider: "zai" }] }] },
    };
    const actual = validateSections(FILE, parsed);

    expect(actual).toEqual(expected);
  });

  it("keeps a retired id the user defines in full as a custom provider", () => {
    const custom = {
      id: "groq",
      label: "My Groq",
      protocol: "openai-chat",
      baseUrl: "https://api.groq.com/openai/v1",
      keyVariable: "MY_GROQ_KEY",
      models: ["openai/gpt-oss-120b"],
      tier: "paid",
    };
    const parsed = { providers: [custom], routes: [{ model: "*", chain: [{ provider: "groq" }] }] };

    const expected = { isOk: true, value: parsed };
    const actual = validateSections(FILE, parsed);

    expect(actual).toEqual(expected);
  });

  it("reads absent sections as empty lists", () => {
    const expected = { isOk: true, value: { providers: [], routes: [] } };
    const actual = validateSections(FILE, { version: 1 });

    expect(actual).toEqual(expected);
  });

  it("accepts a preset override, a custom provider and routes that use both", () => {
    const parsed = {
      providers: [
        { id: "zai", models: ["glm-4.7-flash"] },
        {
          id: "local-ollama",
          label: "Ollama",
          protocol: "openai-chat",
          baseUrl: "http://127.0.0.1:11434/v1",
          keyVariable: "OLLAMA_API_KEY",
          models: ["qwen3:8b"],
          tier: "free",
        },
      ],
      routes: [
        {
          model: "claude-*",
          chain: [
            { provider: "local-ollama", model: "qwen3:8b" },
            { provider: "zai", model: "glm-4.7-flash" },
          ],
        },
      ],
    };

    const expected = { isOk: true, value: parsed };
    const actual = validateSections(FILE, parsed);

    expect(actual).toEqual(expected);
  });

  it("accepts a chain entry without a model, which stands for the provider's preset models", () => {
    const parsed = { routes: [{ model: "*", chain: [{ provider: "zai" }] }] };

    const expected = { isOk: true, value: { providers: [], routes: parsed.routes } };
    const actual = validateSections(FILE, parsed);

    expect(actual).toEqual(expected);
  });

  it("refuses an entry without a model when its provider lists no models", () => {
    const parsed = {
      providers: [{ id: "zai", models: [] }],
      routes: [{ model: "*", chain: [{ provider: "zai" }] }],
    };

    const expectedKey = "routes[0].chain[0].model";
    const expectedReason = "provider zai lists no models, so this entry has none to take";
    const actual = errorOf(parsed);

    expect(actual?.key).toBe(expectedKey);
    expect(actual?.reason).toBe(expectedReason);
  });

  it("names the chain entry whose provider is unknown", () => {
    const parsed = {
      routes: [
        { model: "*", chain: [{ provider: "zai", model: "glm-4.5-flash" }] },
        { model: "gpt-6", chain: [{ provider: "zaii", model: "glm-4.5-flash" }] },
      ],
    };

    const expectedKey = "routes[1].chain[0].provider";
    const expectedReason = 'found "zaii", which is neither a preset nor an entry of "providers"';
    const actual = errorOf(parsed);

    expect(actual?.key).toBe(expectedKey);
    expect(actual?.reason).toBe(expectedReason);
  });

  it("names the missing fields of a custom provider", () => {
    const parsed = {
      providers: [{ id: "my-proxy", label: "My proxy", protocol: "openai-chat", models: [] }],
    };

    const expected = {
      file: FILE,
      key: "providers[0]",
      reason: '"my-proxy" is not a preset, and a custom provider needs baseUrl, tier',
      fix: "add the missing fields, or use the id of a preset: nvidia-nim, openrouter, mistral, cerebras, cloudflare, google, zai, google-paid, openai, azure-openai, ollama, deepseek, moonshot, xai, anthropic",
    };
    const actual = errorOf(parsed);

    expect(actual).toEqual(expected);
  });

  it.each([
    [{ providers: {} }, "providers", "found {}, expected a list of providers"],
    [{ providers: null }, "providers", "found null, expected a list of providers"],
    [{ routes: null }, "routes", "found null, expected a list of routes"],
    [
      { providers: [{ id: "my-proxy", baseUrl: "https://{account-id}.example/v1" }] },
      "providers[0].baseUrl",
      "expected a URL starting with https:// or http://, with {VARIABLE} placeholders only; the value is hidden because it may contain a key",
    ],
    [
      { routes: [{ model: "claude *", chain: [] }] },
      "routes[0].model",
      'found "claude *", expected a model name with no spaces, optionally ending in "*", or "*" alone',
    ],
    [
      { providers: [{ id: "Z.ai Cloud" }] },
      "providers[0].id",
      'found "Z.ai Cloud", expected an id of lowercase letters, digits and dashes',
    ],
    [
      { providers: [{ id: "zai", protocol: "openai" }] },
      "providers[0].protocol",
      'found "openai", expected "openai-chat", "openai-responses" or "anthropic-messages"',
    ],
    [
      { providers: [{ id: "zai", baseUrl: "api.z.ai" }] },
      "providers[0].baseUrl",
      "expected a URL starting with https:// or http://, with {VARIABLE} placeholders only; the value is hidden because it may contain a key",
    ],
    [
      { providers: [{ id: "zai", tier: "freemium" }] },
      "providers[0].tier",
      'found "freemium", expected "free" or "paid"',
    ],
    [
      { routes: [{ model: "claude-*-latest", chain: [] }] },
      "routes[0].model",
      'found "claude-*-latest", expected a model name with no spaces, optionally ending in "*", or "*" alone',
    ],
    [
      { routes: [{ model: "*", chain: [] }] },
      "routes[0].chain",
      "found [], expected a non-empty list of provider entries",
    ],
    [
      { routes: [{ model: "*", chain: [{ provider: "zai", model: " " }] }] },
      "routes[0].chain[0].model",
      `found " ", expected a model id, or no model for the provider's preset models`,
    ],
  ])("rejects %j at %s", (parsed, expectedKey, expectedReason) => {
    const actual = errorOf(parsed);

    expect(actual?.key).toBe(expectedKey);
    expect(actual?.reason).toBe(expectedReason);
  });

  it("rejects a URL with a query key without echoing the secret", () => {
    const secret = "private-token-12345678";
    const actual = errorOf({
      providers: [{ id: "zai", baseUrl: `https://api.example/v1?key=${secret}` }],
    });
    const actualMessage = JSON.stringify(actual);

    expect(actual?.key).toBe("providers[0].baseUrl");
    expect(actualMessage).not.toContain(secret);
  });

  it("rejects a top-level section it does not know, so a typo is not ignored", () => {
    const parsed = { version: 1, routs: [] };

    const expected = {
      file: FILE,
      key: "routs",
      reason: '"routs" is not a known field',
      fix: "remove it, or use one of: version, providers, routes",
    };
    const actual = errorOf(parsed);

    expect(actual).toEqual(expected);
  });

  it.each([
    ["allowPaid", "yes"],
    ["dailyRequestCap", 0],
    ["dailyRequestCap", 1.5],
    ["dailyRequestCap", "2"],
  ])("rejects %s set to %j", (field, value) => {
    const actual = validateSections(FILE, { providers: [{ id: "anthropic", [field]: value }] });

    const expectedKey = `providers[0].${field}`;

    expect(actual).toMatchObject({ isOk: false, error: { key: expectedKey } });
  });

  it("accepts a paid opt-in with a daily cap", () => {
    const actual = validateSections(FILE, {
      providers: [{ id: "anthropic", allowPaid: true, dailyRequestCap: 50 }],
    });

    expect(actual.isOk).toBe(true);
  });

  it("rejects a field it does not know, so a typo is not ignored", () => {
    const parsed = { providers: [{ id: "zai", baseURL: "https://api.z.ai/api/paas/v4" }] };

    const expected = {
      file: FILE,
      key: "providers[0].baseURL",
      reason: '"baseURL" is not a known field',
      fix: "remove it, or use one of: id, label, protocol, baseUrl, models, tier, keyVariable, enabled, allowPaid, dailyRequestCap",
    };
    const actual = errorOf(parsed);

    expect(actual).toEqual(expected);
  });

  it.each([
    [{ providers: [{ id: "zai" }, { id: "zai" }] }, "providers[1].id"],
    [
      {
        routes: [
          { model: "*", chain: [{ provider: "zai", model: "a" }] },
          { model: "*", chain: [{ provider: "zai", model: "b" }] },
        ],
      },
      "routes[1].model",
    ],
  ])("rejects a repeated entry in %j", (parsed, expectedKey) => {
    const actual = errorOf(parsed);

    expect(actual?.key).toBe(expectedKey);
  });

  it("names the file's own index for an error after a retired entry", () => {
    const parsed = {
      providers: [
        { id: "groq", allowPaid: false },
        { id: "zai", tier: "bogus" },
      ],
    };

    const expectedKey = "providers[1].tier";
    const actual = errorOf(parsed);

    expect(actual?.key).toBe(expectedKey);
  });

  it("names the file's own chain index for an error after a retired entry", () => {
    const parsed = {
      routes: [
        { model: "fast", chain: [{ provider: "groq" }] },
        { model: "x", chain: [{ provider: "groq" }, { provider: "zai", model: 5 }] },
      ],
    };

    const expectedKey = "routes[1].chain[1].model";
    const actual = errorOf(parsed);

    expect(actual?.key).toBe(expectedKey);
  });

  it("drops a retired id written without a key, since it only adjusted the old preset", () => {
    const parsed = {
      providers: [
        {
          id: "groq",
          label: "Groq",
          protocol: "openai-chat",
          baseUrl: "https://api.groq.com/openai/v1",
          models: ["openai/gpt-oss-120b"],
          tier: "free",
        },
      ],
    };

    const expected = { isOk: true, value: { providers: [], routes: [] } };
    const actual = validateSections(FILE, parsed);

    expect(actual).toEqual(expected);
  });

  it("refuses enabled on a provider that uses a key, where it would do nothing", () => {
    const parsed = {
      providers: [
        { id: "ollama", enabled: true },
        { id: "zai", enabled: false },
      ],
    };

    const expectedKey = "providers[1].enabled";
    const actual = errorOf(parsed);

    expect(actual?.key).toBe(expectedKey);
  });
});
