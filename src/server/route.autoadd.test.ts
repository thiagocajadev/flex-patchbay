import { describe, expect, it } from "vitest";
import { keyRingOf } from "./key.fixtures.ts";
import { addToCatchAll, watchKeyAdditions } from "./route.autoadd.ts";
import type { RouteSetting } from "./route.resolve.ts";
import type { LoadedSettings, SettingsResult } from "./settings.contract.ts";
import type { SettingsService } from "./settings.service.ts";

const NAMED: RouteSetting = { model: "fast", chain: [{ provider: "zai" }] };

function createFakeSettings(routes: RouteSetting[]): {
  settings: SettingsService;
  saved: RouteSetting[][];
} {
  const keys: Record<string, string> = {};
  const saved: RouteSetting[][] = [];
  const load = async (): Promise<SettingsResult<LoadedSettings>> => ({
    isOk: true,
    value: {
      directory: "/settings",
      keys: keyRingOf({ ...keys }),
      settings: { version: 1, providers: [], routes: saved.at(-1) ?? routes },
    },
  });
  const settings = {
    load,
    setKey: async (name: string, value: string) => {
      keys[name] = value;

      return { isOk: true as const, value: undefined };
    },
    saveRoutes: async (next: RouteSetting[]) => {
      saved.push(next);

      return { isOk: true as const, value: {} };
    },
  } as unknown as SettingsService;
  const fake = { settings, saved };

  return fake;
}

describe("addToCatchAll", () => {
  it("appends a provider to the end of the Any model list on Automatic", () => {
    const routes = [NAMED, { model: "*", chain: [{ provider: "nvidia-nim" }] }];

    const expected = [
      NAMED,
      { model: "*", chain: [{ provider: "nvidia-nim" }, { provider: "zai" }] },
    ];
    const actual = addToCatchAll(routes, ["zai"]);

    expect(actual).toEqual(expected);
  });

  it("creates the list when there is no route, and adds nothing to routes without one", () => {
    const expectedCreated = [{ model: "*", chain: [{ provider: "zai" }] }];
    const actualCreated = addToCatchAll([], ["zai"]);
    const actualNamedOnly = addToCatchAll([NAMED], ["google"]);

    expect(actualCreated).toEqual(expectedCreated);
    expect(actualNamedOnly).toBeUndefined();
  });

  it("leaves a list that already holds the provider", () => {
    const routes = [{ model: "*", chain: [{ provider: "zai", model: "glm-4.5-flash" }] }];

    const actual = addToCatchAll(routes, ["zai"]);

    expect(actual).toBeUndefined();
  });
});

describe("watchKeyAdditions", () => {
  it("adds a free provider when its key is saved, and never a paid one", async () => {
    const { settings, saved } = createFakeSettings([{ model: "*", chain: [] }]);
    const watched = watchKeyAdditions(settings);

    await watched.setKey("ZAI_API_KEY", "gsk_one");
    await watched.setKey("ZAI_API_KEY", "gsk_two");
    await watched.setKey("MISTRAL_API_KEY", "mis");

    const expectedSaved = [[{ model: "*", chain: [{ provider: "zai" }] }]];

    expect(saved).toEqual(expectedSaved);
  });

  it("brings a removed provider back when its key is saved again, and leaves other removed ones out", async () => {
    const { settings, saved } = createFakeSettings([{ model: "*", chain: [] }]);
    const watched = watchKeyAdditions(settings);

    await watched.setKey("ZAI_API_KEY", "gsk");
    await watched.setKey("GEMINI_API_KEY", "gem");
    saved.push([{ model: "*", chain: [] }]);
    await watched.setKey("ZAI_API_KEY", "gsk_again");

    const expectedChain = [{ provider: "zai" }];

    expect(saved.at(-1)?.[0]?.chain).toEqual(expectedChain);
  });

  it("adds Cloudflare only once its account id is saved too", async () => {
    const { settings, saved } = createFakeSettings([{ model: "*", chain: [] }]);
    const watched = watchKeyAdditions(settings);

    await watched.setKey("CLOUDFLARE_API_KEY", "cf");
    const actualAfterKey = saved.length;
    await watched.setKey("CLOUDFLARE_ACCOUNT_ID", "acct");

    const expectedAfterKey = 0;
    const expectedChain = [{ provider: "cloudflare" }];

    expect(actualAfterKey).toBe(expectedAfterKey);
    expect(saved.at(-1)?.[0]?.chain).toEqual(expectedChain);
  });
});
