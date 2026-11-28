import { describe, expect, it } from "vitest";
import type { Provider, RouteSetting } from "@/api/api.contract.ts";
import {
  AUTOMATIC,
  addEntry,
  addRoute,
  chooseNewEntryProvider,
  describeNotReady,
  findRouteIssues,
  isSameRoutes,
  listAddableProviders,
  listModelOptions,
  moveEntry,
  proposeCatchAll,
  type RouteDraft,
  removeEntry,
  renameRoute,
  splitRoutes,
  toDrafts,
  toSettings,
} from "./routes.view.ts";

const ROUTES: RouteSetting[] = [
  {
    model: "claude-*",
    chain: [
      { provider: "zai", model: "first" },
      { provider: "google", model: "second" },
      { provider: "nvidia-nim", model: "third" },
    ],
  },
];

const BASE_PROVIDER: Provider = {
  id: "base",
  label: "Base",
  protocol: "openai-chat",
  baseUrl: "https://example.com/v1",
  keyVariable: "BASE_API_KEY",
  models: ["base-model"],
  tier: "free",
};

const PROVIDERS: Provider[] = [
  {
    ...BASE_PROVIDER,
    id: "nvidia-nim",
    label: "NVIDIA",
    keyVariable: "NVIDIA_API_KEY",
    models: ["nv-model"],
  },
  {
    ...BASE_PROVIDER,
    id: "zai",
    label: "Z.ai",
    keyVariable: "ZAI_API_KEY",
    models: ["zai-model"],
  },
];

function chainModels(routes: RouteSetting[]): string[] {
  const models = routes[0]?.chain.map((entry) => entry.model ?? AUTOMATIC) ?? [];

  return models;
}

describe("route drafts", () => {
  it("round-trips the saved routes and reports no change", () => {
    const drafts = toDrafts(ROUTES);

    const expected = ROUTES;
    const actual = toSettings(drafts);
    const reordered = ROUTES.map((route) => ({
      chain: route.chain.map((entry) => ({ model: entry.model, provider: entry.provider })),
      model: route.model,
    }));
    const actualIsSame = isSameRoutes(drafts, reordered);

    expect(actual).toEqual(expected);
    expect(actualIsSame).toBe(true);
  });

  it("moves an entry up and down inside its chain, and stops at the ends", () => {
    const drafts = toDrafts(ROUTES);
    const routeKey = drafts[0]?.key ?? "";
    const secondKey = drafts[0]?.chain[1]?.key ?? "";
    const firstKey = drafts[0]?.chain[0]?.key ?? "";

    const expectedUp = ["second", "first", "third"];
    const expectedDown = ["first", "third", "second"];
    const expectedAtTop = ["first", "second", "third"];
    const actualUp = chainModels(toSettings(moveEntry(drafts, routeKey, secondKey, -1)));
    const actualDown = chainModels(toSettings(moveEntry(drafts, routeKey, secondKey, 1)));
    const actualAtTop = chainModels(toSettings(moveEntry(drafts, routeKey, firstKey, -1)));

    expect(actualUp).toEqual(expectedUp);
    expect(actualDown).toEqual(expectedDown);
    expect(actualAtTop).toEqual(expectedAtTop);
  });

  it("adds an automatic entry on the first provider that has a key, and removes one", () => {
    const drafts = toDrafts(ROUTES);
    const routeKey = drafts[0]?.key ?? "";
    const providerId = chooseNewEntryProvider(PROVIDERS, new Set(["zai"]));
    const added = addEntry(drafts, routeKey, providerId);
    const removed = removeEntry(drafts, routeKey, drafts[0]?.chain[0]?.key ?? "");

    const expectedAdded = { provider: "zai" };
    const actualAdded = toSettings(added)[0]?.chain.at(-1);
    const expectedRemoved = ["second", "third"];
    const actualRemoved = chainModels(toSettings(removed));

    expect(actualAdded).toEqual(expectedAdded);
    expect(actualRemoved).toEqual(expectedRemoved);
  });
});

describe("the any-model list", () => {
  it("proposes a catch-all with the ready free providers and allowed paid ones, in order, all automatic", () => {
    const providers: Provider[] = [
      ...PROVIDERS,
      { ...BASE_PROVIDER, id: "mistral", tier: "paid" },
      { ...BASE_PROVIDER, id: "anthropic", tier: "paid", allowPaid: true },
    ];
    const readyIds = new Set(["zai", "nvidia-nim", "mistral", "anthropic"]);

    const expected: RouteSetting[] = [
      {
        model: "*",
        chain: [{ provider: "nvidia-nim" }, { provider: "zai" }, { provider: "anthropic" }],
      },
    ];
    const actual = toSettings([proposeCatchAll(providers, readyIds)]);

    expect(actual).toEqual(expected);
  });

  it("saves an automatic entry without a model and keeps a chosen one", () => {
    const saved: RouteSetting[] = [
      { model: "*", chain: [{ provider: "zai" }, { provider: "nvidia-nim", model: "nv-model" }] },
    ];

    const expected = saved;
    const actual = toSettings(toDrafts(saved));
    const actualIsSame = isSameRoutes(toDrafts(saved), saved);

    expect(actual).toEqual(expected);
    expect(actualIsSame).toBe(true);
  });

  it("splits the catch-all from the advanced routes", () => {
    const drafts = toDrafts([...ROUTES, { model: "*", chain: [{ provider: "zai" }] }]);

    const expectedCatchAll = "*";
    const expectedAdvanced = ["claude-*"];
    const { catchAll, advanced } = splitRoutes(drafts);
    const actualAdvanced = advanced.map((draft) => draft.model);

    expect(catchAll?.model).toBe(expectedCatchAll);
    expect(actualAdvanced).toEqual(expectedAdvanced);
  });

  it("offers the providers not yet in the list, and keeps a hand-saved model as a choice", () => {
    const drafts = toDrafts([{ model: "*", chain: [{ provider: "zai" }] }]);
    const zai = PROVIDERS[1];

    const expectedAddable = ["nvidia-nim"];
    const expectedOptions = ["zai-model", "my-own-model"];
    const expectedAutomaticOptions = ["zai-model"];
    const actualAddable = listAddableProviders(drafts[0] as RouteDraft, PROVIDERS).map(
      (provider) => provider.id,
    );
    const actualOptions = listModelOptions(zai, "my-own-model");
    const actualAutomaticOptions = listModelOptions(zai, AUTOMATIC);

    expect(actualAddable).toEqual(expectedAddable);
    expect(actualOptions).toEqual(expectedOptions);
    expect(actualAutomaticOptions).toEqual(expectedAutomaticOptions);
  });
});

describe("findRouteIssues", () => {
  it("accepts the saved routes", () => {
    const expected: unknown[] = [];
    const actual = findRouteIssues(toDrafts(ROUTES));

    expect(actual).toEqual(expected);
  });

  it("names an empty route, a duplicate name and a name with spaces", () => {
    const base = toDrafts(ROUTES);
    const withEmpty = addRoute(base, "");
    const withDuplicate = addRoute(base, "claude-*");
    const spaced = renameRoute(base, base[0]?.key ?? "", "claude sonnet");

    const expectedEmpty = [
      { text: "routes.issueEmptyName", params: { position: 2 }, isNameIssue: true },
      { text: "routes.issueEmptyChain", params: { name: "", route: 2 }, isNameIssue: false },
    ];
    const expectedDuplicate = { text: "routes.issueDuplicate", params: { name: "claude-*" } };
    const expectedSpaced = { text: "routes.issueSpaces", params: { name: "claude sonnet" } };
    const actualEmpty = findRouteIssues(withEmpty);
    const actualDuplicate = findRouteIssues(withDuplicate)[0];
    const actualSpaced = findRouteIssues(spaced)[0];

    expect(actualEmpty).toMatchObject(expectedEmpty);
    expect(new Set(actualEmpty.map((issue) => issue.key)).size).toBe(actualEmpty.length);
    expect(actualDuplicate).toMatchObject(expectedDuplicate);
    expect(actualSpaced).toMatchObject(expectedSpaced);
  });
});

describe("describeNotReady", () => {
  it("asks for a key on a provider that uses one, and for Activate on a local provider", () => {
    const keyed = { id: "zai", keyVariable: "ZAI_API_KEY" } as Provider;
    const local = { id: "ollama" } as Provider;

    const actualKeyed = describeNotReady(keyed).badge;
    const actualLocal = describeNotReady(local).badge;

    expect(actualKeyed).toBe("routes.noKey");
    expect(actualLocal).toBe("routes.inactive");
  });
});
