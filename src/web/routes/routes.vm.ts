import { useMemo, useState } from "react";
import type { ApiProblem, Provider, RouteSetting, SettingsPage } from "@/api/api.contract.ts";
import { useAction, useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { buildProviderRows } from "@/providers/providers.view.ts";
import {
  addEntry,
  addRoute,
  chooseNewEntryProvider,
  type EntryDraft,
  findRouteIssues,
  isSameRoutes,
  moveEntry,
  proposeCatchAll,
  type RouteDraft,
  removeEntry,
  removeRoute,
  renameRoute,
  splitRoutes,
  toDrafts,
  toSettings,
  updateEntry,
} from "./routes.view.ts";

type SaveFeedback = { kind: "saved" } | { kind: "problem"; problem: ApiProblem };

const NO_ROUTES: readonly RouteSetting[] = [];
const NO_PROVIDERS: readonly Provider[] = [];

function useRoutesVM() {
  const settings = useApi(settingsApi.fetchSettings);
  const page = settings.data;
  const savedRoutes = page?.routes ?? NO_ROUTES;
  const providers = page?.providers ?? NO_PROVIDERS;
  const readyIds = useMemo(() => listReadyIds(page), [page]);
  const savedDrafts = useMemo(() => toDrafts(savedRoutes), [savedRoutes]);
  // why: with no route at all, the page starts from the catch-all proposal; nothing is written until Save
  const proposal = useMemo(() => {
    const proposed = proposeCatchAll(providers, readyIds);
    const isProposed = page !== undefined && savedRoutes.length === 0 && proposed.chain.length > 0;
    const proposedDrafts = isProposed ? [proposed] : undefined;

    return proposedDrafts;
  }, [page, savedRoutes, providers, readyIds]);
  const [edited, setEdited] = useState<RouteDraft[] | undefined>(undefined);
  const [isProposalDismissed, setIsProposalDismissed] = useState(false);
  const [hasTriedSave, setHasTriedSave] = useState(false);
  const [feedback, setFeedback] = useState<SaveFeedback | undefined>(undefined);
  const [confirmingKey, setConfirmingKey] = useState<string | undefined>(undefined);
  const [providerToAdd, setProviderToAdd] = useState("");
  const saving = useAction(settingsApi.saveRoutes);
  const drafts = edited ?? (isProposalDismissed ? undefined : proposal) ?? savedDrafts;
  const { catchAll, advanced } = splitRoutes(drafts);
  const canProposeCatchAll = proposeCatchAll(providers, readyIds).chain.length > 0;
  const hasReadyCatchAllEntry =
    catchAll?.chain.some((entry) => readyIds.has(entry.provider)) ?? false;
  const issues = findRouteIssues(drafts);
  const isDirty = page !== undefined && !isSameRoutes(drafts, savedRoutes);

  const edit = (change: (current: RouteDraft[]) => RouteDraft[]) => {
    setEdited(change(drafts));
    setFeedback(undefined);
    setConfirmingKey(undefined);
  };

  const save = async () => {
    setHasTriedSave(true);

    if (issues.length > 0) {
      return;
    }

    const result = await saving.start(toSettings(drafts));

    if (!result.isOk) {
      setFeedback({ kind: "problem", problem: result.problem });
      return;
    }

    settings.replace(result.value);
    setEdited(undefined);
    setHasTriedSave(false);
    setFeedback({ kind: "saved" });
  };

  const discard = () => {
    setEdited(undefined);
    setIsProposalDismissed(true);
    setHasTriedSave(false);
    setFeedback(undefined);
  };

  const askRemoveRoute = (routeKey: string) => {
    if (confirmingKey !== routeKey) {
      setConfirmingKey(routeKey);
      return;
    }

    edit((current) => removeRoute(current, routeKey));
  };

  const viewModel = {
    catchAll,
    advanced,
    providers,
    readyIds,
    canProposeCatchAll,
    hasReadyCatchAllEntry,
    providerToAdd,
    issues: hasTriedSave ? issues : [],
    isDirty,
    feedback,
    confirmingKey,
    isSaving: saving.isRunning,
    isLoading: settings.isLoading && page === undefined,
    error: page === undefined ? settings.error : undefined,
    reload: settings.reload,
    save,
    discard,
    addRoute: () => edit((current) => addRoute(current, "")),
    addCatchAll: () => edit((current) => [proposeCatchAll(providers, readyIds), ...current]),
    renameRoute: (routeKey: string, model: string) =>
      edit((current) => renameRoute(current, routeKey, model)),
    askRemoveRoute,
    addEntry: (routeKey: string) =>
      edit((current) => addEntry(current, routeKey, chooseNewEntryProvider(providers, readyIds))),
    chooseProviderToAdd: setProviderToAdd,
    // why: the provider joins on a button press, because arrow keys on a closed select fire change on Windows (WCAG 3.2.2)
    addChosenProvider: (routeKey: string) => {
      if (providerToAdd === "") {
        return;
      }

      edit((current) => addEntry(current, routeKey, providerToAdd));
      setProviderToAdd("");
    },
    updateEntry: (routeKey: string, entryKey: string, change: Partial<Omit<EntryDraft, "key">>) =>
      edit((current) => updateEntry(current, routeKey, entryKey, change)),
    removeEntry: (routeKey: string, entryKey: string) =>
      edit((current) => removeEntry(current, routeKey, entryKey)),
    moveEntry: (routeKey: string, entryKey: string, offset: -1 | 1) =>
      edit((current) => moveEntry(current, routeKey, entryKey, offset)),
  };

  return viewModel;
}

function listReadyIds(page: SettingsPage | undefined): ReadonlySet<string> {
  const rows = page === undefined ? [] : buildProviderRows(page);
  const readyIds = new Set(rows.filter((row) => row.isReady).map((row) => row.id));

  return readyIds;
}

type RoutesViewModel = ReturnType<typeof useRoutesVM>;

export type { RoutesViewModel, SaveFeedback };
export { useRoutesVM };
