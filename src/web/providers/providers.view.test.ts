import { describe, expect, it } from "vitest";
import type { SettingsPage } from "@/api/api.contract.ts";
import {
  addProviderSetting,
  buildCustomProvider,
  buildPaidSetting,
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
    { name: "GROQ_API_KEY", isSet: true, hint: "••••cdef", source: "vault" },
    { name: "CLOUDFLARE_API_TOKEN", isSet: true, source: "env-file" },
    { name: "CLOUDFLARE_ACCOUNT_ID", isSet: false },
    { name: "LOCAL_KEY", isSet: false },
  ],
  storage: "keychain",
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

  it("carries the masked tail and where each saved key lives, nothing for an unset one", () => {
    const expected = [
      {
        name: "CLOUDFLARE_API_TOKEN",
        isSet: true,
        hint: undefined,
        sourceLabel: "providers.sourceEnvFile",
      },
      { name: "CLOUDFLARE_ACCOUNT_ID", isSet: false, hint: undefined, sourceLabel: undefined },
    ];
    const expectedGroq = {
      name: "GROQ_API_KEY",
      isSet: true,
      hint: "••••cdef",
      sourceLabel: "providers.sourceVault",
    };
    const rows = buildProviderRows(PAGE);
    const actual = rows[1]?.variables;
    const actualGroq = rows[0]?.variables[0];

    expect(actual).toEqual(expected);
    expect(actualGroq).toEqual(expectedGroq);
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

describe("buildPaidSetting", () => {
  it("adds the opt-in to the existing override and keeps its other fields", () => {
    const overrides = [{ id: "anthropic", models: ["claude-haiku-5-5"], dailyRequestCap: 9 }];

    const expected = {
      isOk: true,
      value: [
        { id: "anthropic", models: ["claude-haiku-5-5"], allowPaid: true, dailyRequestCap: 5 },
      ],
    };
    const actual = buildPaidSetting(overrides, "anthropic", { allowPaid: true, dailyCap: " 5 " });

    expect(actual).toEqual(expected);
  });

  it("drops the cap when the field is empty and refuses a cap that is not a whole number", () => {
    const overrides = [{ id: "anthropic", allowPaid: true, dailyRequestCap: 9 }];

    const expectedEmpty = { isOk: true, value: [{ id: "anthropic", allowPaid: false }] };
    const actualEmpty = buildPaidSetting(overrides, "anthropic", {
      allowPaid: false,
      dailyCap: "",
    });
    const actualRefused = ["0", "2.5", "-1", "ten"].map(
      (dailyCap) => buildPaidSetting(overrides, "anthropic", { allowPaid: true, dailyCap }).isOk,
    );

    expect(actualEmpty).toEqual(expectedEmpty);
    expect(actualRefused).toEqual([false, false, false, false]);
  });
});

describe("key source and tier labels", () => {
  it("does not promise encryption for a .env key when there is no keychain", () => {
    const rows = buildProviderRows({ ...PAGE, storage: "file" });

    const actual = rows[1]?.variables[0]?.sourceLabel;

    expect(actual).toBe("providers.sourceEnvFilePlain");
  });

  it("labels a paid provider allowed once its settings opt in", () => {
    const allowed = PAGE.providers.map((provider) =>
      provider.id === "local" ? { ...provider, allowPaid: true } : provider,
    );

    const actual = buildProviderRows({ ...PAGE, providers: allowed })[2]?.tierLabel;

    expect(actual).toBe("providers.tierPaidAllowed");
  });
});
