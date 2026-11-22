import { Alert } from "@/components/ui/alert.tsx";
import { Card } from "@/components/ui/card.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { LoadError, LoadingRows, ScreenFrame } from "@/shell/screen.frame.tsx";
import { CustomProviders } from "./custom-provider.form.tsx";
import { ProviderRow } from "./provider.row.tsx";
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
      <Card>
        <ul className="flex flex-col divide-y divide-border">
          {viewModel.rows.map((row) => (
            <ProviderRow
              key={row.id}
              row={row}
              isOpen={viewModel.openId === row.id}
              onToggle={viewModel.toggle}
              applyPage={viewModel.applyPage}
              overrides={viewModel.overrides}
            />
          ))}
        </ul>
      </Card>
      <CustomProviders
        rows={viewModel.customRows}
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

export { ProvidersScreen };
