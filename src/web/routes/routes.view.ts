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
// why: an empty model in a draft is the automatic choice, saved as an entry with no model
const AUTOMATIC = "";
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
    chain: route.chain.map((entry) => ({
      key: createKey("entry"),
      provider: entry.provider,
      model: entry.model ?? AUTOMATIC,
    })),
  }));

  return drafts;
}

// why: an entry with no model is saved without one, so the proxy takes the provider's preset models, best first
function toSettings(drafts: readonly RouteDraft[]): RouteSetting[] {
  const routes = drafts.map((draft) => ({
    model: draft.model.trim(),
    chain: draft.chain.map((entry) => {
      const model = entry.model.trim();
      const setting =
        model === AUTOMATIC ? { provider: entry.provider } : { provider: entry.provider, model };

      return setting;
    }),
  }));

  return routes;
}

function isSameRoutes(drafts: readonly RouteDraft[], saved: readonly RouteSetting[]): boolean {
  const isSame = JSON.stringify(toSettings(drafts)) === JSON.stringify(toSettings(toDrafts(saved)));

  return isSame;
}

// why: the page proposes the catch-all with the providers that can answer now, free ones and paid ones already allowed, in preset order
function proposeCatchAll(
  providers: readonly Provider[],
  readyIds: ReadonlySet<string>,
): RouteDraft {
  const usable = providers.filter(
    (provider) =>
      readyIds.has(provider.id) && (provider.tier === "free" || provider.allowPaid === true),
  );
  const proposal: RouteDraft = {
    key: createKey("route"),
    model: CATCH_ALL,
    chain: usable.map((provider) => ({
      key: createKey("entry"),
      provider: provider.id,
      model: AUTOMATIC,
    })),
  };

  return proposal;
}

function splitRoutes(drafts: readonly RouteDraft[]): {
  catchAll: RouteDraft | undefined;
  advanced: RouteDraft[];
} {
  const catchAll = drafts.find((draft) => draft.model.trim() === CATCH_ALL);
  const advanced = drafts.filter((draft) => draft !== catchAll);
  const split = { catchAll, advanced };

  return split;
}

function listAddableProviders(draft: RouteDraft, providers: readonly Provider[]): Provider[] {
  const used = new Set(draft.chain.map((entry) => entry.provider));
  const addable = providers.filter((provider) => !used.has(provider.id));

  return addable;
}

// why: a model saved by hand that is not in the provider's list stays a choice, so opening the page never changes it
function listModelOptions(provider: Provider | undefined, current: string): string[] {
  const models = provider?.models ?? [];
  const isKept = current !== AUTOMATIC && !models.includes(current);
  const options = isKept ? [...models, current] : models;

  return options;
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
function chooseNewEntryProvider(
  providers: readonly Provider[],
  readyIds: ReadonlySet<string>,
): string {
  const provider = providers.find((candidate) => readyIds.has(candidate.id)) ?? providers[0];
  const providerId = provider?.id ?? "";

  return providerId;
}

function addEntry(
  drafts: readonly RouteDraft[],
  routeKey: string,
  providerId: string,
): RouteDraft[] {
  const entry: EntryDraft = { key: createKey("entry"), provider: providerId, model: AUTOMATIC };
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

type NotReadyText = { badge: TextKey; help: TextKey; option: TextKey };

const NO_KEY_TEXT: NotReadyText = {
  badge: "routes.noKey",
  help: "routes.noKeyHelp",
  option: "routes.providerNoKey",
};
const INACTIVE_TEXT: NotReadyText = {
  badge: "routes.inactive",
  help: "routes.inactiveHelp",
  option: "routes.providerInactive",
};

// why: a provider without a key is a local runtime that waits for Activate, so asking for a key would send the user to a field that does not exist
function describeNotReady(provider: Provider | undefined): NotReadyText {
  const isLocal = provider !== undefined && provider.keyVariable === undefined;
  const described = isLocal ? INACTIVE_TEXT : NO_KEY_TEXT;

  return described;
}

export type { EntryDraft, NotReadyText, RouteDraft, RouteIssue };
export {
  AUTOMATIC,
  addEntry,
  addRoute,
  CATCH_ALL,
  chooseNewEntryProvider,
  describeNotReady,
  findRouteIssues,
  isSameRoutes,
  listAddableProviders,
  listModelOptions,
  moveEntry,
  proposeCatchAll,
  removeEntry,
  removeRoute,
  renameRoute,
  splitRoutes,
  toDrafts,
  toSettings,
  updateEntry,
};
