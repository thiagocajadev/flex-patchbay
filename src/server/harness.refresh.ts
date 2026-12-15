import type {
  HarnessConnector,
  HarnessId,
  HarnessTarget,
  HarnessView,
} from "./harness.contract.ts";
import type { ServiceLog } from "./service.log.ts";
import type { SettingsService } from "./settings.service.ts";

type HarnessRefresher = { refresh: () => Promise<HarnessId[]> };

type RefreshPlan = {
  connectors: readonly HarnessConnector[];
  readTarget: () => Promise<HarnessTarget | undefined>;
  log?: ServiceLog;
};

// why: saves can follow each other faster than files are written, so each refresh waits for the one before it
function createHarnessRefresher(plan: RefreshPlan): HarnessRefresher {
  let queue: Promise<unknown> = Promise.resolve();
  const refresher: HarnessRefresher = {
    refresh: () => {
      const next = queue.then(() => refreshOutdated(plan));

      queue = next.catch(() => undefined);

      return next;
    },
  };

  return refresher;
}

// why: a connected harness follows the routes and keys without a click (developer, 2026-11-26); only a file that points here with this proxy's token can be outdated, so no other file is touched
async function refreshOutdated(plan: RefreshPlan): Promise<HarnessId[]> {
  const target = await plan.readTarget();

  if (target === undefined) {
    return [];
  }

  const refreshed: HarnessId[] = [];

  for (const connector of plan.connectors) {
    const view = await connector.inspect(target);

    if (!isRefreshable(view)) {
      continue;
    }

    const applied = await connector.connect({ ...target, model: view.model });

    if (applied.isOk) {
      refreshed.push(connector.id);
      await plan.log?.write("harness.refresh", `${view.name} now matches the routes and keys`);
    }
  }

  return refreshed;
}

// why: a credential entry exists only to hold this proxy's token, so an old token there is always stale; an absent entry is never created, which keeps Disconnect (developer, 2026-12-14, Retranca SPEC Q1)
function isRefreshable(view: HarnessView): boolean {
  const isStaleCredential = view.storage === "credential" && view.state === "outdated-token";
  const shouldRefresh = view.state === "outdated-setup" || isStaleCredential;

  return shouldRefresh;
}

// why: every change to keys, providers or routes can change the models a harness is offered
function watchSettingsChanges(
  settings: SettingsService,
  onChange: () => Promise<unknown>,
): SettingsService {
  const afterChange = async <Result extends { isOk: boolean }>(result: Result): Promise<Result> => {
    if (result.isOk) {
      await onChange();
    }

    return result;
  };
  const watched: SettingsService = {
    ...settings,
    setKey: async (name, value) => afterChange(await settings.setKey(name, value)),
    removeKey: async (name) => afterChange(await settings.removeKey(name)),
    saveProviders: async (providers) => afterChange(await settings.saveProviders(providers)),
    saveRoutes: async (routes) => afterChange(await settings.saveRoutes(routes)),
  };

  return watched;
}

export type { HarnessRefresher };
export { createHarnessRefresher, watchSettingsChanges };
