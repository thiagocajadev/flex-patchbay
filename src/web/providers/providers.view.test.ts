import { describe, expect, it } from "vitest";
import type { SettingsPage } from "@/api/api.contract.ts";
import {
  addProviderSetting,
  buildCustomProvider,
  buildLocalSetting,
  buildPaidSetting,
  buildProviderRows,
  nextOpenPanel,
  type OpenPanel,
  removeProviderSetting,
} from "./providers.view.ts";

const PAGE: SettingsPage = {
  providers: [
    {
      id: "zai",
      label: "Z.ai",
      protocol: "openai-chat",
      baseUrl: "https://api.z.ai/api/paas/v4",
      keyVariable: "ZAI_API_KEY",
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
    {
      name: "ZAI_API_KEY",
      isSet: true,
      hint: "••••cdef",
      source: "vault",
      hosts: ["api.z.ai"],
      savedFor: ["api.z.ai"],
    },
    { name: "CLOUDFLARE_API_TOKEN", isSet: true, source: "env-file", hosts: [], savedFor: [] },
    { name: "CLOUDFLARE_ACCOUNT_ID", isSet: false, hosts: [], savedFor: [] },
    { name: "LOCAL_KEY", isSet: false, hosts: [], savedFor: [] },
  ],
  unbound: {},
  storage: "keychain",
  presetIds: ["zai", "cloudflare"],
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
        hosts: [],
        savedFor: [],
        isUnbound: false,
      },
      {
        name: "CLOUDFLARE_ACCOUNT_ID",
        isSet: false,
        hint: undefined,
        sourceLabel: undefined,
        hosts: [],
        savedFor: [],
        isUnbound: false,
      },
    ];
    const expectedZai = {
      name: "ZAI_API_KEY",
      isSet: true,
      hint: "••••cdef",
      sourceLabel: "providers.sourceVault",
      hosts: ["api.z.ai"],
      savedFor: ["api.z.ai"],
      isUnbound: false,
    };
    const rows = buildProviderRows(PAGE);
    const actual = rows[1]?.variables;
    const actualZai = rows[0]?.variables[0];

    expect(actual).toEqual(expected);
    expect(actualZai).toEqual(expectedZai);
  });
});

describe("keys saved for another host", () => {
  it("leaves a provider not ready while its key was saved for another host", () => {
    const page = { ...PAGE, unbound: { zai: ["ZAI_API_KEY"] } };
    const rows = buildProviderRows(page);
    const actualReady = rows[0]?.isReady;
    const actualUnbound = rows[0]?.variables[0]?.isUnbound;

    expect(actualReady).toBe(false);
    expect(actualUnbound).toBe(true);
  });

  it("names the hosts the key was saved for, though no provider goes there now", () => {
    const page: SettingsPage = {
      ...PAGE,
      variables: PAGE.variables.map((variable) =>
        variable.name === "ZAI_API_KEY" ? { ...variable, hosts: [] } : variable,
      ),
      unbound: { zai: ["ZAI_API_KEY"] },
    };

    const actual = buildProviderRows(page)[0]?.variables[0];

    expect(actual?.hosts).toEqual([]);
    expect(actual?.savedFor).toEqual(["api.z.ai"]);
  });
});

describe("local providers", () => {
  const ollama = {
    id: "ollama",
    label: "Ollama (local)",
    protocol: "openai-chat" as const,
    baseUrl: "http://127.0.0.1:11434/v1",
    tier: "free" as const,
  };

  it.each([
    ["off", { models: [] }, false],
    ["on without models", { models: [], enabled: true }, false],
    ["on with models", { models: ["qwen3.5:4b"], enabled: true }, true],
  ])("shows a keyless provider %s with no key field", (_, fields, expectedReady) => {
    const page: SettingsPage = { ...PAGE, providers: [{ ...ollama, ...fields }] };

    const [actual] = buildProviderRows(page);

    expect(actual?.isLocal).toBe(true);
    expect(actual?.isReady).toBe(expectedReady);
    expect(actual?.isEnabled).toBe(expectedReady);
    expect(actual?.variables).toEqual([]);
  });

  it("switches the provider off and keeps the models it read", () => {
    const overrides = [{ id: "ollama", enabled: true, models: ["qwen3.5:4b"] }];

    const expected = [{ id: "ollama", enabled: false, models: ["qwen3.5:4b"] }];
    const actual = buildLocalSetting(overrides, "ollama", false);

    expect(actual).toEqual(expected);
  });
});

describe("buildCustomProvider", () => {
  it("trims fields and splits the model list", () => {
    const expected = {
      isOk: true,
      value: { ...FORM, models: ["qwen", "llama"] },
    };
    const actual = buildCustomProvider({ ...FORM, id: " my-box " }, ["zai"]);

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
  const actual = buildCustomProvider({ ...FORM, id: "zai" }, ["zai", "my-box"]);

  expect(actual).toEqual(expected);
});

describe("provider settings list", () => {
  it("replaces an entry with the same id and removes one by id", () => {
    const overrides = [{ id: "zai", models: ["x"] }, { id: "my-box" }];

    const expectedAdded = [{ id: "my-box" }, { id: "zai", models: ["y"] }];
    const expectedRemoved = [{ id: "zai", models: ["x"] }];
    const actualAdded = addProviderSetting(overrides, { id: "zai", models: ["y"] });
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

describe("nextOpenPanel", () => {
  const KEY_OF_ZAI: OpenPanel = { providerId: "zai", panel: "key" };

  it.each([
    ["opens a panel when none is open", undefined, KEY_OF_ZAI, KEY_OF_ZAI],
    ["closes the open panel asked again", KEY_OF_ZAI, KEY_OF_ZAI, undefined],
    [
      "swaps to the other panel of the same row",
      KEY_OF_ZAI,
      { providerId: "zai", panel: "paid" },
      { providerId: "zai", panel: "paid" },
    ],
    [
      "closes another row's panel when one opens",
      KEY_OF_ZAI,
      { providerId: "ollama", panel: "details" },
      { providerId: "ollama", panel: "details" },
    ],
  ] as const)("%s", (_, current, requested, expected) => {
    const actual = nextOpenPanel(current, requested);

    expect(actual).toEqual(expected);
  });
});
