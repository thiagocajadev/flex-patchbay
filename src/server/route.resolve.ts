import type { UpstreamProtocol } from "./conversation.contract.ts";
import type { ChainEntry, CooldownTracker } from "./fallback.policy.ts";
import type { KeyRing } from "./key.binding.ts";
import {
  type Connection,
  describeNotReady,
  type Provider,
  type ProviderRegistry,
  type ProviderTier,
  resolveConnection,
} from "./provider.registry.ts";
import { findProviderModel } from "./route.provider.ts";

type ChainEntrySetting = { provider: string; model?: string };

type RouteSetting = { model: string; chain: ChainEntrySetting[] };

type ResolvedEntry = {
  provider: string;
  model: string;
  protocol: UpstreamProtocol;
  baseUrl: string;
  apiKey: string;
  tier: ProviderTier;
};

type CoolingEntry = ChainEntry & { endsAt: number };

type SkippedEntry = { provider: string; model: string; reason: string };

type RouteFailureKind = "no_route" | "not_set_up" | "cooling";

type RouteFailure = {
  kind: RouteFailureKind;
  reason: string;
  fix: string;
  coolingEntries?: CoolingEntry[];
};

type RouteResult = { isOk: true; value: ResolvedEntry[] } | { isOk: false; error: RouteFailure };

type RouteRequest = {
  requestedModel: string;
  routes: readonly RouteSetting[];
  registry: ProviderRegistry;
  keys: KeyRing;
  cooldowns: CooldownTracker;
};

const WILDCARD = "*";

function resolveRoute(request: RouteRequest): RouteResult {
  const route = findRoute(request);

  if (route === undefined) {
    const noRoute = failRoute({
      kind: "no_route",
      reason: `no route matches the model "${request.requestedModel}"`,
      fix: `add a route for "${request.requestedModel}", or a catch-all route with the model "*"`,
    });

    return noRoute;
  }

  const configuredEntries = selectConfiguredEntries(route, request);

  if (configuredEntries.length === 0) {
    const noProvider = failRoute({
      kind: "not_set_up",
      reason: `no provider of the route "${route.model}" is set up in .env, so the model "${request.requestedModel}" has no answer`,
      fix: describeMissingSetup(route, request),
    });

    return noProvider;
  }

  const resolved = excludeCoolingEntries(route, configuredEntries, request.cooldowns);

  return resolved;
}

// why: a route's own name wins, then a provider model named by the harness, then the longest pattern, so a picked model is not swallowed by the catch-all
function findRoute(request: RouteRequest): RouteSetting | undefined {
  const { routes, requestedModel } = request;
  const exactRoute = routes.find((route) => route.model === requestedModel);

  if (exactRoute !== undefined) {
    return exactRoute;
  }

  const providerRoute = composeProviderRoute(request);

  if (providerRoute !== undefined) {
    return providerRoute;
  }

  const matchingPatterns = routes
    .filter((route) => route.model.endsWith(WILDCARD))
    .filter((route) => requestedModel.startsWith(route.model.slice(0, -WILDCARD.length)));
  const longestPattern = matchingPatterns.reduce<RouteSetting | undefined>(
    (longest, route) =>
      longest === undefined || route.model.length > longest.model.length ? route : longest,
    undefined,
  );

  return longestPattern;
}

// why: a picked provider model that fails moves on down the Any model list, as every other request does (feat SPEC, Q4)
function composeProviderRoute(request: RouteRequest): RouteSetting | undefined {
  const providerModel = findProviderModel(request, request.requestedModel);

  if (providerModel === undefined) {
    return undefined;
  }

  const catchAll = request.routes.find((route) => route.model === WILDCARD);
  const providerRoute: RouteSetting = {
    model: request.requestedModel,
    chain: [
      { provider: providerModel.provider.id, model: providerModel.model },
      ...(catchAll?.chain ?? []),
    ],
  };

  return providerRoute;
}

function selectConfiguredEntries(route: RouteSetting, request: RouteRequest): ResolvedEntry[] {
  const configuredEntries: ResolvedEntry[] = [];

  for (const entry of expandChain(route.chain, request.registry)) {
    const provider = request.registry.get(entry.provider);
    const connection =
      provider === undefined ? undefined : resolveConnection(provider, request.keys);

    if (provider !== undefined && connection?.isOk) {
      configuredEntries.push(toResolvedEntry(provider, entry.model, connection.value));
    }
  }

  return configuredEntries;
}

// why: an entry without a model stands for every preset model of its provider, best first, so a retired or exhausted model moves on to the next one (Routes screen SPEC)
function expandChain(
  chain: readonly ChainEntrySetting[],
  registry: ProviderRegistry,
): ChainEntry[] {
  const seenEntries = new Set<string>();
  const expanded = chain
    .flatMap((entry) => listEntryModels(entry, registry))
    .filter((entry) => {
      const entryKey = `${entry.provider}/${entry.model}`;
      const isFirst = !seenEntries.has(entryKey);

      seenEntries.add(entryKey);

      return isFirst;
    });

  return expanded;
}

function listEntryModels(entry: ChainEntrySetting, registry: ProviderRegistry): ChainEntry[] {
  const models =
    entry.model === undefined ? (registry.get(entry.provider)?.models ?? []) : [entry.model];
  const entries = models.map((model) => ({ provider: entry.provider, model }));

  return entries;
}

function toResolvedEntry(provider: Provider, model: string, connection: Connection): ResolvedEntry {
  const resolvedEntry: ResolvedEntry = {
    provider: provider.id,
    model,
    protocol: provider.protocol,
    baseUrl: connection.baseUrl,
    apiKey: connection.apiKey,
    tier: provider.tier,
  };

  return resolvedEntry;
}

function excludeCoolingEntries(
  route: RouteSetting,
  entries: readonly ResolvedEntry[],
  cooldowns: CooldownTracker,
): RouteResult {
  const availableEntries = entries.filter((entry) => cooldowns.cooldownEndsAt(entry) === undefined);

  if (availableEntries.length > 0) {
    const available: RouteResult = { isOk: true, value: availableEntries };

    return available;
  }

  const coolingEntries = entries.map((entry) => ({
    provider: entry.provider,
    model: entry.model,
    endsAt: cooldowns.cooldownEndsAt(entry) ?? 0,
  }));
  const allCooling = failRoute({
    kind: "cooling",
    reason: `every provider of the route "${route.model}" is cooling down: ${describeCooling(coolingEntries)}`,
    fix: "wait until the first cooldown ends, or add another provider to the route",
    coolingEntries,
  });

  return allCooling;
}

function describeCooling(coolingEntries: readonly CoolingEntry[]): string {
  const descriptions = coolingEntries.map(
    (entry) => `${entry.provider} ${entry.model} until ${new Date(entry.endsAt).toISOString()}`,
  );
  const description = descriptions.join(", ");

  return description;
}

// why: providers that miss a variable are fixed in .env, and a provider without a key is switched on from the Providers screen
function describeMissingSetup(route: RouteSetting, request: RouteRequest): string {
  const providerIds = [...new Set(route.chain.map((entry) => entry.provider))];
  const missingParts: string[] = [];
  const inactiveIds: string[] = [];

  for (const providerId of providerIds) {
    const provider = request.registry.get(providerId);
    const connection =
      provider === undefined ? undefined : resolveConnection(provider, request.keys);

    if (connection?.isOk === false && connection.inactive !== undefined) {
      inactiveIds.push(providerId);
    } else if (connection?.isOk === false) {
      missingParts.push(`${connection.missingVariables.join(" and ")} for ${providerId}`);
    }
  }

  const fixes = [
    ...(missingParts.length === 0 ? [] : [`in .env, set ${missingParts.join(", or ")}`]),
    ...(inactiveIds.length === 0 ? [] : [`on Providers, activate ${inactiveIds.join(" or ")}`]),
  ];
  const listed = fixes.join(", or ");

  return listed;
}

// why: a chain failure names every entry, so the entries left out before the engine starts carry their reason too (Epic 6 SPEC)
function listSkippedEntries(
  request: RouteRequest,
  resolved: readonly ResolvedEntry[],
): SkippedEntry[] {
  const route = findRoute(request);
  const tried = new Set(resolved.map((entry) => `${entry.provider}/${entry.model}`));
  const skipped = expandChain(route?.chain ?? [], request.registry)
    .filter((entry) => !tried.has(`${entry.provider}/${entry.model}`))
    .map((entry) => ({
      provider: entry.provider,
      model: entry.model,
      reason: describeSkip(entry, request),
    }));

  return skipped;
}

function describeSkip(entry: ChainEntry, request: RouteRequest): string {
  const provider = request.registry.get(entry.provider);

  if (provider === undefined) {
    return `skipped: provider ${entry.provider} is not configured`;
  }

  const connection = resolveConnection(provider, request.keys);

  if (!connection.isOk) {
    const missing = `skipped: ${describeNotReady(provider, connection)}`;

    return missing;
  }

  const endsAt = request.cooldowns.cooldownEndsAt(entry);
  const reason =
    endsAt === undefined
      ? "skipped"
      : `skipped: cooling down until ${new Date(endsAt).toISOString()}`;

  return reason;
}

function failRoute(error: RouteFailure): RouteResult {
  const failed: RouteResult = { isOk: false, error };

  return failed;
}

export type {
  ChainEntrySetting,
  CoolingEntry,
  ResolvedEntry,
  RouteFailure,
  RouteFailureKind,
  RouteResult,
  RouteSetting,
  SkippedEntry,
};
export { listSkippedEntries, resolveRoute };
