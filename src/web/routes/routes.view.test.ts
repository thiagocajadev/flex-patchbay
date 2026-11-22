import { describe, expect, it } from "vitest";
import type { Provider, RouteSetting } from "@/api/api.contract.ts";
import {
  addEntry,
  addRoute,
  findRouteIssues,
  isSameRoutes,
  moveEntry,
  removeEntry,
  renameRoute,
  toDrafts,
  toSettings,
} from "./routes.view.ts";

const ROUTES: RouteSetting[] = [
  {
    model: "claude-*",
    chain: [
      { provider: "groq", model: "first" },
      { provider: "google", model: "second" },
      { provider: "nvidia-nim", model: "third" },
    ],
  },
];

const PROVIDERS: Provider[] = [
  {
    id: "nvidia-nim",
    label: "NVIDIA",
    protocol: "openai-chat",
    baseUrl: "https://example.com/v1",
    keyVariable: "NVIDIA_API_KEY",
    models: ["nv-model"],
    tier: "free",
  },
  {
    id: "groq",
    label: "Groq",
    protocol: "openai-chat",
    baseUrl: "https://example.com/v1",
    keyVariable: "GROQ_API_KEY",
    models: ["groq-model"],
    tier: "free",
  },
];

function chainModels(routes: RouteSetting[]): string[] {
  const models = routes[0]?.chain.map((entry) => entry.model) ?? [];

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

  it("adds an entry on the first provider that has a key, and removes one", () => {
    const drafts = toDrafts(ROUTES);
    const routeKey = drafts[0]?.key ?? "";
    const added = addEntry(drafts, routeKey, PROVIDERS, new Set(["groq"]));
    const removed = removeEntry(drafts, routeKey, drafts[0]?.chain[0]?.key ?? "");

    const expectedAdded = { provider: "groq", model: "groq-model" };
    const actualAdded = toSettings(added)[0]?.chain.at(-1);
    const expectedRemoved = ["second", "third"];
    const actualRemoved = chainModels(toSettings(removed));

    expect(actualAdded).toEqual(expectedAdded);
    expect(actualRemoved).toEqual(expectedRemoved);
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
