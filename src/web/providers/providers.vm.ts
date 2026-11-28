import { useCallback, useState } from "react";
import type { ApiProblem, ProviderCheck, SettingsPage } from "@/api/api.contract.ts";
import { useAction, useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { groupProviderRows, listFilterOptions, type ProviderFilter } from "./providers.filter.ts";
import {
  addProviderSetting,
  buildCustomProvider,
  buildLocalSetting,
  buildPaidSetting,
  buildProviderRows,
  type CustomProviderForm,
  nextOpenPanel,
  type OpenPanel,
  type PaidGuardForm,
  type ProviderRowView,
  removeProviderSetting,
} from "./providers.view.ts";

type KeyFeedback =
  | { kind: "check"; check: ProviderCheck }
  | { kind: "saved" }
  | { kind: "removed" }
  | { kind: "need-value" }
  | { kind: "problem"; problem: ApiProblem };

type CustomFeedback =
  | { kind: "invalid"; field: keyof CustomProviderForm; isTaken: boolean }
  | { kind: "problem"; problem: ApiProblem };

type PaidFeedback =
  | { kind: "saved" }
  | { kind: "invalid-cap" }
  | { kind: "problem"; problem: ApiProblem };

const EMPTY_FORM: CustomProviderForm = {
  id: "",
  label: "",
  protocol: "openai-chat",
  baseUrl: "",
  keyVariable: "",
  models: "",
  tier: "free",
};

function useProvidersVM() {
  const settings = useApi(settingsApi.fetchSettings);
  const [openPanel, setOpenPanel] = useState<OpenPanel | undefined>(undefined);
  const [filter, setFilter] = useState<ProviderFilter>("all");
  const rows: ProviderRowView[] =
    settings.data === undefined ? [] : buildProviderRows(settings.data);
  const customRows = rows.filter((row) => row.isCustom);
  const toggle = useCallback(
    (requested: OpenPanel) => setOpenPanel((current) => nextOpenPanel(current, requested)),
    [],
  );
  const viewModel = {
    rows,
    groups: groupProviderRows(rows, filter),
    filterOptions: listFilterOptions(rows),
    filter,
    chooseFilter: setFilter,
    customRows,
    overrides: settings.data?.overrides ?? [],
    isKeychainMissing: settings.data?.storage === "file",
    isLoading: settings.isLoading && settings.data === undefined,
    error: settings.data === undefined ? settings.error : undefined,
    reload: settings.reload,
    applyPage: settings.replace,
    openPanel,
    toggle,
  };

  return viewModel;
}

function useKeyFormVM(row: ProviderRowView, applyPage: (page: SettingsPage) => void) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<KeyFeedback | undefined>(undefined);
  const [isConfirmingRemove, setIsConfirmingRemove] = useState(false);
  const typed = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value.trim() !== ""),
  );
  const hasTyped = Object.keys(typed).length > 0;
  const hasSavedKey = row.variables[0]?.isSet ?? false;
  const testing = useAction(settingsApi.checkProvider);
  const saving = useAction(saveVariables);
  const removing = useAction(settingsApi.removeKey);

  const change = (name: string, value: string) => {
    setValues((current) => ({ ...current, [name]: value }));
    setIsConfirmingRemove(false);
  };

  const test = async () => {
    if (!hasTyped && !row.isReady) {
      setFeedback({ kind: "need-value" });
      return;
    }

    const result = await testing.start(row.id, typed);

    setFeedback(
      result.isOk
        ? { kind: "check", check: result.value }
        : { kind: "problem", problem: result.problem },
    );
  };

  const save = async () => {
    if (!hasTyped) {
      setFeedback({ kind: "need-value" });
      return;
    }

    const result = await saving.start(typed);

    if (!result.isOk) {
      setFeedback({ kind: "problem", problem: result.problem });
      return;
    }

    applyPage(result.value);
    setValues({});
    setFeedback({ kind: "saved" });
  };

  const remove = async () => {
    if (!isConfirmingRemove) {
      setIsConfirmingRemove(true);
      return;
    }

    setIsConfirmingRemove(false);

    const keyName = row.variables[0]?.name ?? "";
    const result = await removing.start(keyName);

    if (!result.isOk) {
      setFeedback({ kind: "problem", problem: result.problem });
      return;
    }

    applyPage(result.value);
    setFeedback({ kind: "removed" });
  };

  const viewModel = {
    values,
    feedback,
    isConfirmingRemove,
    hasSavedKey,
    isTesting: testing.isRunning,
    isSaving: saving.isRunning,
    isRemoving: removing.isRunning,
    change,
    test,
    save,
    remove,
  };

  return viewModel;
}

// why: each variable is a separate PUT, and the last answer carries the page after every write
async function saveVariables(typed: Readonly<Record<string, string>>) {
  let last: Awaited<ReturnType<typeof settingsApi.saveKey>> | undefined;

  for (const [name, value] of Object.entries(typed)) {
    last = await settingsApi.saveKey(name, value);

    if (!last.isOk) {
      return last;
    }
  }

  if (last === undefined) {
    throw new Error("saveVariables needs at least one value");
  }

  return last;
}

function usePaidGuardVM(
  row: ProviderRowView,
  overrides: SettingsPage["overrides"],
  applyPage: (page: SettingsPage) => void,
) {
  const [form, setForm] = useState<PaidGuardForm>(() => ({
    allowPaid: row.allowPaid,
    dailyCap: row.dailyRequestCap === undefined ? "" : String(row.dailyRequestCap),
  }));
  const [feedback, setFeedback] = useState<PaidFeedback | undefined>(undefined);
  const saving = useAction(settingsApi.saveProviders);

  const save = async () => {
    const built = buildPaidSetting(overrides, row.id, form);

    if (!built.isOk) {
      setFeedback({ kind: "invalid-cap" });
      return;
    }

    const result = await saving.start(built.value);

    if (!result.isOk) {
      setFeedback({ kind: "problem", problem: result.problem });
      return;
    }

    applyPage(result.value);
    setFeedback({ kind: "saved" });
  };

  const viewModel = {
    form,
    feedback,
    isSaving: saving.isRunning,
    change: (next: Partial<PaidGuardForm>) => {
      setForm((current) => ({ ...current, ...next }));
      setFeedback(undefined);
    },
    save,
  };

  return viewModel;
}

type LocalAction = "read" | "deactivate";

type LocalFeedback = { kind: "problem"; action: LocalAction; problem: ApiProblem };

// why: Activate and Update models read the installed models on the server, and Deactivate only switches the setting off
function useLocalProviderVM(
  row: ProviderRowView,
  overrides: SettingsPage["overrides"],
  applyPage: (page: SettingsPage) => void,
) {
  const [feedback, setFeedback] = useState<LocalFeedback | undefined>(undefined);
  const detecting = useAction(settingsApi.detectProvider);
  const saving = useAction(settingsApi.saveProviders);
  const finish = (
    action: LocalAction,
    result: Awaited<ReturnType<typeof settingsApi.saveProviders>>,
  ) => {
    if (!result.isOk) {
      setFeedback({ kind: "problem", action, problem: result.problem });
      return;
    }

    setFeedback(undefined);
    applyPage(result.value);
  };
  const viewModel = {
    feedback,
    isReading: detecting.isRunning,
    isBusy: detecting.isRunning || saving.isRunning,
    activate: async () => finish("read", await detecting.start(row.id)),
    deactivate: async () =>
      finish("deactivate", await saving.start(buildLocalSetting(overrides, row.id, false))),
  };

  return viewModel;
}

type LocalProviderViewModel = ReturnType<typeof useLocalProviderVM>;

function useCustomProviderVM(
  overrides: SettingsPage["overrides"],
  takenIds: readonly string[],
  applyPage: (page: SettingsPage) => void,
) {
  const [form, setForm] = useState<CustomProviderForm>(EMPTY_FORM);
  const [isOpen, setIsOpen] = useState(false);
  const [feedback, setFeedback] = useState<CustomFeedback | undefined>(undefined);
  const [confirmingId, setConfirmingId] = useState<string | undefined>(undefined);
  const saving = useAction(settingsApi.saveProviders);

  const change = <Field extends keyof CustomProviderForm>(
    field: Field,
    value: CustomProviderForm[Field],
  ) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const add = async () => {
    const built = buildCustomProvider(form, takenIds);

    if (!built.isOk) {
      setFeedback({ kind: "invalid", field: built.field, isTaken: built.isTaken });
      return;
    }

    const result = await saving.start(addProviderSetting(overrides, built.value));

    if (!result.isOk) {
      setFeedback({ kind: "problem", problem: result.problem });
      return;
    }

    applyPage(result.value);
    setForm(EMPTY_FORM);
    setFeedback(undefined);
    setIsOpen(false);
  };

  const remove = async (providerId: string) => {
    if (confirmingId !== providerId) {
      setConfirmingId(providerId);
      return;
    }

    setConfirmingId(undefined);

    const result = await saving.start(removeProviderSetting(overrides, providerId));

    if (!result.isOk) {
      setFeedback({ kind: "problem", problem: result.problem });
      return;
    }

    applyPage(result.value);
  };

  const viewModel = {
    form,
    isOpen,
    feedback,
    confirmingId,
    isSaving: saving.isRunning,
    open: () => setIsOpen(true),
    close: () => {
      setIsOpen(false);
      setFeedback(undefined);
    },
    change,
    add,
    remove,
  };

  return viewModel;
}

export type { CustomFeedback, KeyFeedback, LocalProviderViewModel, PaidFeedback };
export { useCustomProviderVM, useKeyFormVM, useLocalProviderVM, usePaidGuardVM, useProvidersVM };
