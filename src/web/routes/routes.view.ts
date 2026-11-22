import type { Provider, RouteSetting } from "@/api/api.contract.ts";
import type { TextKey } from "@/i18n/text.en.ts";
import type { TextParams } from "@/i18n/text.format.ts";

type EntryDraft = { key: string; provider: string; model: string };

type RouteDraft = { key: string; model: string; chain: EntryDraft[] };

type RouteIssue = {
  key: string;
  routeKey: string;
  isNameIssue: boolean;
  text: TextKey;
  params: TextParams;
};

const CATCH_ALL = "*";
const WHITESPACE = /\s/;

let nextKey = 0;

// why: list rows need keys that survive reordering, so a draft never uses its position as key
function createKey(prefix: string): string {
  nextKey += 1;

  const key = `${prefix}-${nextKey}`;

  return key;
}

function toDrafts(routes: readonly RouteSetting[]): RouteDraft[] {
  const drafts = routes.map((route) => ({
    key: createKey("route"),
    model: route.model,
    chain: route.chain.map((entry) => ({ key: createKey("entry"), ...entry })),
  }));

  return drafts;
}

function toSettings(drafts: readonly RouteDraft[]): RouteSetting[] {
  const routes = drafts.map((draft) => ({
    model: draft.model.trim(),
    chain: draft.chain.map((entry) => ({ provider: entry.provider, model: entry.model.trim() })),
  }));

  return routes;
}

function isSameRoutes(drafts: readonly RouteDraft[], saved: readonly RouteSetting[]): boolean {
  const normalized = saved.map((route) => ({
    model: route.model,
    chain: route.chain.map((entry) => ({ provider: entry.provider, model: entry.model })),
  }));
  const isSame = JSON.stringify(toSettings(drafts)) === JSON.stringify(normalized);

  return isSame;
}

function findRouteIssues(drafts: readonly RouteDraft[]): RouteIssue[] {
  const names = drafts.map((draft) => draft.model.trim());
  const issues = drafts.flatMap((draft, routeIndex) => {
    const name = names[routeIndex] ?? "";
    const route = routeIndex + 1;
    const routeIssues: RouteIssue[] = [];
    const add = (kind: string, text: TextKey, params: TextParams, isNameIssue = false) =>
      routeIssues.push({
        key: `${draft.key}-${kind}`,
        routeKey: draft.key,
        isNameIssue,
        text,
        params,
      });

    if (name === "") {
      add("name", "routes.issueEmptyName", { position: route }, true);
    } else if (WHITESPACE.test(name)) {
      add("name", "routes.issueSpaces", { name }, true);
    } else if (names.indexOf(name) !== routeIndex) {
      add("name", "routes.issueDuplicate", { name }, true);
    }

    if (draft.chain.length === 0) {
      add("chain", "routes.issueEmptyChain", { name, route });
    }

    draft.chain.forEach((entry, entryIndex) => {
      if (entry.model.trim() === "") {
        add(`model-${entry.key}`, "routes.issueEmptyModel", {
          name,
          route,
          position: entryIndex + 1,
        });
      }
    });

    return routeIssues;
  });

  return issues;
}

function addRoute(drafts: readonly RouteDraft[], model: string): RouteDraft[] {
  const next = [...drafts, { key: createKey("route"), model, chain: [] }];

  return next;
}

function removeRoute(drafts: readonly RouteDraft[], routeKey: string): RouteDraft[] {
  const next = drafts.filter((draft) => draft.key !== routeKey);

  return next;
}

function renameRoute(drafts: readonly RouteDraft[], routeKey: string, model: string): RouteDraft[] {
  const next = drafts.map((draft) => (draft.key === routeKey ? { ...draft, model } : draft));

  return next;
}

// why: a new entry starts on a provider that already has a key, so it can answer right away
function addEntry(
  drafts: readonly RouteDraft[],
  routeKey: string,
  providers: readonly Provider[],
  readyIds: ReadonlySet<string>,
): RouteDraft[] {
  const provider = providers.find((candidate) => readyIds.has(candidate.id)) ?? providers[0];
  const entry: EntryDraft = {
    key: createKey("entry"),
    provider: provider?.id ?? "",
    model: provider?.models[0] ?? "",
  };
  const next = changeChain(drafts, routeKey, (chain) => [...chain, entry]);

  return next;
}

function updateEntry(
  drafts: readonly RouteDraft[],
  routeKey: string,
  entryKey: string,
  change: Partial<Omit<EntryDraft, "key">>,
): RouteDraft[] {
  const next = changeChain(drafts, routeKey, (chain) =>
    chain.map((entry) => (entry.key === entryKey ? { ...entry, ...change } : entry)),
  );

  return next;
}

function removeEntry(
  drafts: readonly RouteDraft[],
  routeKey: string,
  entryKey: string,
): RouteDraft[] {
  const next = changeChain(drafts, routeKey, (chain) =>
    chain.filter((entry) => entry.key !== entryKey),
  );

  return next;
}

function moveEntry(
  drafts: readonly RouteDraft[],
  routeKey: string,
  entryKey: string,
  offset: -1 | 1,
): RouteDraft[] {
  const next = changeChain(drafts, routeKey, (chain) => {
    const from = chain.findIndex((entry) => entry.key === entryKey);
    const to = from + offset;
    const moving = chain[from];

    if (moving === undefined || to < 0 || to >= chain.length) {
      return chain;
    }

    const reordered = chain.filter((entry) => entry.key !== entryKey);

    reordered.splice(to, 0, moving);

    return reordered;
  });

  return next;
}

function changeChain(
  drafts: readonly RouteDraft[],
  routeKey: string,
  change: (chain: EntryDraft[]) => EntryDraft[],
): RouteDraft[] {
  const next = drafts.map((draft) =>
    draft.key === routeKey ? { ...draft, chain: change(draft.chain) } : draft,
  );

  return next;
}

export type { EntryDraft, RouteDraft, RouteIssue };
export {
  addEntry,
  addRoute,
  CATCH_ALL,
  findRouteIssues,
  isSameRoutes,
  moveEntry,
  removeEntry,
  removeRoute,
  renameRoute,
  toDrafts,
  toSettings,
  updateEntry,
};
