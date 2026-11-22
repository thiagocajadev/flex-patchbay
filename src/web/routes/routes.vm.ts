import { useMemo, useState } from "react";
import type { ApiProblem } from "@/api/api.contract.ts";
import { useAction, useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { buildProviderRows } from "@/providers/providers.view.ts";
import {
  addEntry,
  addRoute,
  CATCH_ALL,
  type EntryDraft,
  findRouteIssues,
  isSameRoutes,
  moveEntry,
  type RouteDraft,
  removeEntry,
  removeRoute,
  renameRoute,
  toDrafts,
  toSettings,
  updateEntry,
} from "./routes.view.ts";

type SaveFeedback = { kind: "saved" } | { kind: "problem"; problem: ApiProblem };

function useRoutesVM() {
  const settings = useApi(settingsApi.fetchSettings);
  const page = settings.data;
  const savedDrafts = useMemo(() => toDrafts(page?.routes ?? []), [page]);
  const [edited, setEdited] = useState<RouteDraft[] | undefined>(undefined);
  const [hasTriedSave, setHasTriedSave] = useState(false);
  const [feedback, setFeedback] = useState<SaveFeedback | undefined>(undefined);
  const [confirmingKey, setConfirmingKey] = useState<string | undefined>(undefined);
  const saving = useAction(settingsApi.saveRoutes);
  const drafts = edited ?? savedDrafts;
  const providers = page?.providers ?? [];
  const readyIds = new Set(
    page === undefined
      ? []
      : buildProviderRows(page)
          .filter((row) => row.isReady)
          .map((row) => row.id),
  );
  const issues = findRouteIssues(drafts);
  const isDirty = edited !== undefined && !isSameRoutes(edited, page?.routes ?? []);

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
    drafts,
    providers,
    readyIds,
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
    addCatchAll: () =>
      edit((current) => {
        const withRoute = addRoute(current, CATCH_ALL);
        const routeKey = withRoute.at(-1)?.key ?? "";
        const withEntry = addEntry(withRoute, routeKey, providers, readyIds);

        return withEntry;
      }),
    renameRoute: (routeKey: string, model: string) =>
      edit((current) => renameRoute(current, routeKey, model)),
    askRemoveRoute,
    addEntry: (routeKey: string) =>
      edit((current) => addEntry(current, routeKey, providers, readyIds)),
    updateEntry: (routeKey: string, entryKey: string, change: Partial<Omit<EntryDraft, "key">>) =>
      edit((current) => updateEntry(current, routeKey, entryKey, change)),
    removeEntry: (routeKey: string, entryKey: string) =>
      edit((current) => removeEntry(current, routeKey, entryKey)),
    moveEntry: (routeKey: string, entryKey: string, offset: -1 | 1) =>
      edit((current) => moveEntry(current, routeKey, entryKey, offset)),
  };

  return viewModel;
}

type RoutesViewModel = ReturnType<typeof useRoutesVM>;

export type { RoutesViewModel, SaveFeedback };
export { useRoutesVM };
