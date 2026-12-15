import { Alert } from "@/components/ui/alert.tsx";
import { Disclosure } from "@/components/ui/disclosure.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { cn } from "@/lib/ui.classes.ts";
import { LoadError, LoadingRows, ScreenFrame } from "@/shell/screen.frame.tsx";
import { CustomProviders } from "./custom-provider.form.tsx";
import { ProviderRow } from "./provider.row.tsx";
import {
  countReadyProviders,
  type FilterOption,
  isProviderGroupOpenAtStart,
  type ProviderFilter,
} from "./providers.filter.ts";
import { useProvidersVM } from "./providers.vm.ts";

function ProvidersScreen({ settingsDirectory }: { settingsDirectory: string | undefined }) {
  const { text } = useText();
  const viewModel = useProvidersVM();
  const folder = (
    <code className="font-mono text-xs text-foreground">{settingsDirectory ?? "…"}</code>
  );
  const descriptionKey = viewModel.isKeychainMissing
    ? "providers.descriptionFile"
    : "providers.description";
  const [before, after] = text(descriptionKey, { folder: "\u0000" }).split("\u0000");
  const description = (
    <>
      {before}
      {folder}
      {after}
    </>
  );
  const body = viewModel.isLoading ? (
    <LoadingRows count={6} />
  ) : viewModel.error !== undefined ? (
    <LoadError problem={viewModel.error} onRetry={viewModel.reload} />
  ) : (
    <>
      {viewModel.isKeychainMissing ? (
        <Alert tone="warning" title={text("providers.storageFileTitle")}>
          {text("providers.storageFileBody")}
        </Alert>
      ) : null}
      <ProviderFilterSwitch
        options={viewModel.filterOptions}
        filter={viewModel.filter}
        onChoose={viewModel.chooseFilter}
      />
      {viewModel.groups.map((group) => (
        <section key={group.key} aria-labelledby={`providers-${group.key}`}>
          <Disclosure
            isOpenAtStart={isProviderGroupOpenAtStart(group.key, group.rows, viewModel.rows)}
            summary={
              <>
                <h2 id={`providers-${group.key}`} className="text-base font-semibold">
                  {text(group.labelKey)}
                </h2>
                <span className="ml-auto text-xs text-muted-foreground">
                  {text("providers.groupReady", {
                    ready: countReadyProviders(group.rows),
                    total: group.rows.length,
                  })}
                </span>
              </>
            }
          >
            <ul className="flex flex-col divide-y divide-border">
              {group.rows.map((row) => (
                <ProviderRow
                  key={row.id}
                  row={row}
                  openPanel={
                    viewModel.openPanel?.providerId === row.id
                      ? viewModel.openPanel.panel
                      : undefined
                  }
                  onToggle={(panel) => viewModel.toggle({ providerId: row.id, panel })}
                  applyPage={viewModel.applyPage}
                  overrides={viewModel.overrides}
                />
              ))}
            </ul>
          </Disclosure>
        </section>
      ))}
      <CustomProviders
        rows={viewModel.customRows}
        isOpenAtStart={isProviderGroupOpenAtStart("custom", viewModel.customRows, viewModel.rows)}
        takenIds={viewModel.rows.map((row) => row.id)}
        overrides={viewModel.overrides}
        applyPage={viewModel.applyPage}
      />
    </>
  );
  const view = (
    <ScreenFrame title={text("providers.title")} description={description}>
      {body}
    </ScreenFrame>
  );

  return view;
}

type FilterSwitchProps = {
  options: readonly FilterOption[];
  filter: ProviderFilter;
  onChoose: (filter: ProviderFilter) => void;
};

function ProviderFilterSwitch({ options, filter, onChoose }: FilterSwitchProps) {
  const { text } = useText();
  const buttons = options.map((option) => (
    <button
      key={option.filter}
      type="button"
      aria-pressed={option.filter === filter}
      onClick={() => onChoose(option.filter)}
      className={cn(
        "h-8 rounded-sm px-3 text-sm font-medium transition-colors",
        option.filter === filter
          ? "bg-card text-foreground shadow-sm dark:bg-zinc-800"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {text(option.labelKey)}
      <span className="ml-1.5 font-mono text-xs text-muted-foreground">{option.count}</span>
    </button>
  ));
  const view = (
    <fieldset className="flex">
      <legend className="sr-only">{text("providers.filterLabel")}</legend>
      <div className="flex gap-0.5 rounded-md border border-border bg-muted p-0.5">{buttons}</div>
    </fieldset>
  );

  return view;
}

export { ProvidersScreen };
