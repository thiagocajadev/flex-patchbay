import { describe, expect, it } from "vitest";
import type { SettingsPage } from "@/api/api.contract.ts";
import {
  addProviderSetting,
  buildCustomProvider,
  buildProviderRows,
  removeProviderSetting,
} from "./providers.view.ts";

const PAGE: SettingsPage = {
  providers: [
    {
      id: "groq",
      label: "Groq",
      protocol: "openai-chat",
      baseUrl: "https://api.groq.com/openai/v1",
      keyVariable: "GROQ_API_KEY",
      models: ["a", "b"],
      tier: "free",
    },
    {
      id: "cloudflare",
      label: "Cloudflare",
      protocol: "openai-chat",
      baseUrl: "https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1",
      keyVariable: "CLOUDFLARE_API_TOKEN",
      models: ["c"],
      tier: "free",
    },
    {
      id: "local",
      label: "Local",
      protocol: "anthropic-messages",
      baseUrl: "http://localhost:9000",
      keyVariable: "LOCAL_KEY",
      models: ["d"],
      tier: "paid",
    },
  ],
  overrides: [],
  routes: [],
  variables: [
    { name: "GROQ_API_KEY", isSet: true },
    { name: "CLOUDFLARE_API_TOKEN", isSet: true },
    { name: "CLOUDFLARE_ACCOUNT_ID", isSet: false },
    { name: "LOCAL_KEY", isSet: false },
  ],
  presetIds: ["groq", "cloudflare"],
};

const FORM = {
  id: "my-box",
  label: "My box",
  protocol: "openai-chat" as const,
  baseUrl: "http://127.0.0.1:8000/v1",
  keyVariable: "MY_BOX_KEY",
  models: "qwen, llama ,",
  tier: "free" as const,
};

describe("buildProviderRows", () => {
  it("marks a provider ready only when every variable it needs is set", () => {
    const expectedReady = [true, false, false];
    const actualReady = buildProviderRows(PAGE).map((row) => row.isReady);

    expect(actualReady).toEqual(expectedReady);
  });

  it("lists the base URL variables after the key variable", () => {
    const expectedNames = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"];
    const actualNames = buildProviderRows(PAGE)[1]?.variables.map((variable) => variable.name);

    expect(actualNames).toEqual(expectedNames);
  });

  it("tells custom providers from presets and labels tier and protocol", () => {
    const expected = {
      isCustom: true,
      tierLabel: "providers.tierPaid",
      protocolLabel: "providers.protocolAnthropic",
      modelCount: 1,
    };
    const actual = buildProviderRows(PAGE)[2];

    expect(actual).toMatchObject(expected);
  });
});

describe("buildCustomProvider", () => {
  it("trims fields and splits the model list", () => {
    const expected = {
      isOk: true,
      value: { ...FORM, models: ["qwen", "llama"] },
    };
    const actual = buildCustomProvider({ ...FORM, id: " my-box " }, ["groq"]);

    expect(actual).toEqual(expected);
  });

  it.each([
    ["id", { id: "My Box" }],
    ["baseUrl", { baseUrl: "api.example.com" }],
    ["keyVariable", { keyVariable: "MY-KEY" }],
    ["models", { models: " , " }],
  ])("names the field %s when it is invalid", (field, change) => {
    const expected = { isOk: false, field, isTaken: false };
    const actual = buildCustomProvider({ ...FORM, ...change }, []);

    expect(actual).toEqual(expected);
  });
});

it("refuses an id that a preset or another provider already uses", () => {
  const expected = { isOk: false, field: "id", isTaken: true };
  const actual = buildCustomProvider({ ...FORM, id: "groq" }, ["groq", "my-box"]);

  expect(actual).toEqual(expected);
});

describe("provider settings list", () => {
  it("replaces an entry with the same id and removes one by id", () => {
    const overrides = [{ id: "groq", models: ["x"] }, { id: "my-box" }];

    const expectedAdded = [{ id: "my-box" }, { id: "groq", models: ["y"] }];
    const expectedRemoved = [{ id: "groq", models: ["x"] }];
    const actualAdded = addProviderSetting(overrides, { id: "groq", models: ["y"] });
    const actualRemoved = removeProviderSetting(overrides, "my-box");

    expect(actualAdded).toEqual(expectedAdded);
    expect(actualRemoved).toEqual(expectedRemoved);
  });
});
