import type { TextKey } from "@/i18n/text.en.ts";
import type { ProviderRowView } from "./providers.view.ts";

type ProviderFilter = "free" | "paid" | "all";

type ProviderGroupKey = "free" | "paid" | "custom";

type ProviderGroup = { key: "free" | "paid"; labelKey: TextKey; rows: ProviderRowView[] };

type FilterOption = { filter: ProviderFilter; labelKey: TextKey; count: number };

const FILTERS: readonly ProviderFilter[] = ["free", "paid", "all"];
const FILTER_LABELS: Readonly<Record<ProviderFilter, TextKey>> = {
  free: "providers.filterFree",
  paid: "providers.filterPaid",
  all: "providers.filterAll",
};

// why: the project is free first, so free providers lead and paid ones follow, each in alphabetical order (developer, 2026-11-26)
function groupProviderRows(
  rows: readonly ProviderRowView[],
  filter: ProviderFilter,
): ProviderGroup[] {
  const groups: ProviderGroup[] = [
    { key: "free", labelKey: "providers.groupFree", rows: sortByLabel(rows.filter(isFree)) },
    { key: "paid", labelKey: "providers.groupPaid", rows: sortByLabel(rows.filter(isPaidRow)) },
  ];
  const shown = groups.filter(
    (group) => group.rows.length > 0 && (filter === "all" || filter === group.key),
  );

  return shown;
}

function listFilterOptions(rows: readonly ProviderRowView[]): FilterOption[] {
  const counts: Readonly<Record<ProviderFilter, number>> = {
    free: rows.filter(isFree).length,
    paid: rows.filter(isPaidRow).length,
    all: rows.length,
  };
  const options = FILTERS.map((filter) => ({
    filter,
    labelKey: FILTER_LABELS[filter],
    count: counts[filter],
  }));

  return options;
}

// why: a person sees the providers they set up; with none ready yet, the free ones are where to start
function isProviderGroupOpenAtStart(
  groupKey: ProviderGroupKey,
  groupRows: readonly ProviderRowView[],
  allRows: readonly ProviderRowView[],
): boolean {
  const hasReady = countReadyProviders(groupRows) > 0;
  const isFirstRun = groupKey === "free" && countReadyProviders(allRows) === 0;
  const isOpen = hasReady || isFirstRun;

  return isOpen;
}

function countReadyProviders(rows: readonly ProviderRowView[]): number {
  const count = rows.filter((row) => row.isReady).length;

  return count;
}

function sortByLabel(rows: readonly ProviderRowView[]): ProviderRowView[] {
  const sorted = [...rows].sort((first, second) =>
    first.label.localeCompare(second.label, undefined, { sensitivity: "base" }),
  );

  return sorted;
}

function isFree(row: ProviderRowView): boolean {
  const isFreeRow = !row.isPaid;

  return isFreeRow;
}

function isPaidRow(row: ProviderRowView): boolean {
  const isPaid = row.isPaid;

  return isPaid;
}

export type { FilterOption, ProviderFilter, ProviderGroup, ProviderGroupKey };
export { countReadyProviders, groupProviderRows, isProviderGroupOpenAtStart, listFilterOptions };
