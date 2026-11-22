import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import type { Provider } from "@/api/api.contract.ts";
import { Alert } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Select } from "@/components/ui/select.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { LoadError, LoadingRows, ProblemAlert, ScreenFrame } from "@/shell/screen.frame.tsx";
import type { EntryDraft, RouteDraft } from "./routes.view.ts";
import { type RoutesViewModel, useRoutesVM } from "./routes.vm.ts";

function RoutesScreen() {
  const { text } = useText();
  const viewModel = useRoutesVM();
  const description = (
    <>
      {text("routes.description")} {text("routes.patternHelp")}
    </>
  );
  const body = viewModel.isLoading ? (
    <LoadingRows count={3} />
  ) : viewModel.error !== undefined ? (
    <LoadError problem={viewModel.error} onRetry={viewModel.reload} />
  ) : (
    <RouteList viewModel={viewModel} />
  );
  const view = (
    <ScreenFrame title={text("routes.title")} description={description}>
      {body}
    </ScreenFrame>
  );

  return view;
}

function RouteList({ viewModel }: { viewModel: RoutesViewModel }) {
  const { text } = useText();
  const modelLists = viewModel.providers.map((provider) => (
    <datalist key={provider.id} id={`models-${provider.id}`}>
      {provider.models.map((model) => (
        <option key={model} value={model} />
      ))}
    </datalist>
  ));
  const routes =
    viewModel.drafts.length === 0 ? (
      <Card className="flex flex-col items-start gap-4 border-dashed p-6 shadow-none">
        <p className="text-muted-foreground">{text("routes.empty")}</p>
        <Button variant="primary" onClick={viewModel.addCatchAll}>
          <Plus aria-hidden />
          {text("routes.addCatchAll")}
        </Button>
      </Card>
    ) : (
      viewModel.drafts.map((draft) => (
        <RouteCard key={draft.key} draft={draft} viewModel={viewModel} />
      ))
    );
  const view = (
    <div className="flex flex-col gap-6">
      {modelLists}
      {routes}
      <div>
        <Button onClick={viewModel.addRoute}>
          <Plus aria-hidden />
          {text("routes.addRoute")}
        </Button>
      </div>
      <SaveBar viewModel={viewModel} />
    </div>
  );

  return view;
}

function RouteCard({ draft, viewModel }: { draft: RouteDraft; viewModel: RoutesViewModel }) {
  const { text } = useText();
  const nameId = `${draft.key}-name`;
  const isConfirming = viewModel.confirmingKey === draft.key;
  const view = (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-[1_1_16rem] flex-col gap-1.5">
          <Label htmlFor={nameId}>{text("routes.modelName")}</Label>
          <Input
            id={nameId}
            value={draft.model}
            spellCheck={false}
            placeholder="claude-*"
            onChange={(event) => viewModel.renameRoute(draft.key, event.target.value)}
            aria-invalid={viewModel.issues.some(
              (issue) => issue.routeKey === draft.key && issue.isNameIssue,
            )}
            className="max-w-sm font-mono"
          />
        </div>
        <Button
          size="small"
          variant="destructive"
          onClick={() => viewModel.askRemoveRoute(draft.key)}
        >
          {isConfirming
            ? text("routes.removeRouteConfirm", { name: draft.model || "…" })
            : text("routes.removeRoute")}
        </Button>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-xs font-medium text-muted-foreground">
          {text("routes.chain")}
        </legend>
        <ol className="flex flex-col gap-2">
          {draft.chain.map((entry, position) => (
            <EntryRow
              key={entry.key}
              routeKey={draft.key}
              entry={entry}
              position={position}
              count={draft.chain.length}
              viewModel={viewModel}
            />
          ))}
        </ol>
        <div>
          <Button size="small" variant="ghost" onClick={() => viewModel.addEntry(draft.key)}>
            <Plus aria-hidden />
            {text("routes.addEntry")}
          </Button>
        </div>
      </fieldset>
    </Card>
  );

  return view;
}

type EntryRowProps = {
  routeKey: string;
  entry: EntryDraft;
  position: number;
  count: number;
  viewModel: RoutesViewModel;
};

function EntryRow({ routeKey, entry, position, count, viewModel }: EntryRowProps) {
  const { text } = useText();
  const number = position + 1;
  const providerId = `${entry.key}-provider`;
  const modelId = `${entry.key}-model`;
  const isReady = viewModel.readyIds.has(entry.provider);
  const view = (
    <li className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2">
      <span
        aria-hidden
        className="flex size-6 flex-none items-center justify-center rounded-full bg-muted font-mono text-xs text-muted-foreground"
      >
        {number}
      </span>
      <span className="sr-only">{text("routes.entryLabel", { position: number })}</span>
      <label htmlFor={providerId} className="sr-only">
        {text("routes.provider")}
      </label>
      <Select
        id={providerId}
        value={entry.provider}
        onChange={(event) =>
          viewModel.updateEntry(routeKey, entry.key, {
            provider: event.target.value,
            model: firstModel(viewModel.providers, event.target.value),
          })
        }
        className="w-auto min-w-0 flex-[0_1_11rem]"
      >
        {viewModel.providers.some((provider) => provider.id === entry.provider) ? null : (
          <option value={entry.provider} disabled>
            {entry.provider}
          </option>
        )}
        {viewModel.providers.map((provider) => (
          <option key={provider.id} value={provider.id}>
            {provider.label}
          </option>
        ))}
      </Select>
      <label htmlFor={modelId} className="sr-only">
        {text("routes.model")}
      </label>
      <Input
        id={modelId}
        value={entry.model}
        list={`models-${entry.provider}`}
        spellCheck={false}
        onChange={(event) =>
          viewModel.updateEntry(routeKey, entry.key, { model: event.target.value })
        }
        className="min-w-0 flex-[1_1_8rem] font-mono"
      />
      {isReady ? null : (
        <Badge tone="warning" title={text("routes.noKeyHelp")}>
          {text("routes.noKey")}
          <span className="sr-only">{text("routes.noKeyHelp")}</span>
        </Badge>
      )}
      <div className="ml-auto flex flex-none gap-1">
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-disabled={position === 0}
          aria-label={text("routes.moveUp", { position: number })}
          onClick={() => position > 0 && viewModel.moveEntry(routeKey, entry.key, -1)}
        >
          <ArrowUp aria-hidden />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-disabled={position === count - 1}
          aria-label={text("routes.moveDown", { position: number })}
          onClick={() => position < count - 1 && viewModel.moveEntry(routeKey, entry.key, 1)}
        >
          <ArrowDown aria-hidden />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label={text("routes.removeEntry", { position: number })}
          onClick={() => viewModel.removeEntry(routeKey, entry.key)}
        >
          <X aria-hidden />
        </Button>
      </div>
    </li>
  );

  return view;
}

function firstModel(providers: readonly Provider[], providerId: string): string {
  const model = providers.find((provider) => provider.id === providerId)?.models[0] ?? "";

  return model;
}

function SaveBar({ viewModel }: { viewModel: RoutesViewModel }) {
  const { text } = useText();
  const feedback =
    viewModel.feedback?.kind === "problem" ? (
      <ProblemAlert problem={viewModel.feedback.problem} title={text("state.saveFailed")} />
    ) : viewModel.feedback?.kind === "saved" ? (
      <Alert tone="success" title={text("routes.saved")} />
    ) : null;
  const issues =
    viewModel.issues.length === 0 ? null : (
      <Alert tone="warning" title={text("routes.fixFirst")}>
        <ul className="flex flex-col gap-0.5">
          {viewModel.issues.map((issue) => {
            const name =
              issue.params.name === ""
                ? text("routes.unnamedRoute", { route: issue.params.route ?? "" })
                : issue.params.name;
            const message = text(issue.text, { ...issue.params, name: name ?? "" });
            const item = <li key={issue.key}>{message}</li>;

            return item;
          })}
        </ul>
      </Alert>
    );
  const bar = viewModel.isDirty ? (
    <div className="sticky bottom-4 flex flex-col gap-3 rounded-lg border border-border bg-card/95 px-4 py-3 shadow-md backdrop-blur">
      {issues}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-muted-foreground">{text("routes.unsaved")}</span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={viewModel.discard}>
            {text("routes.discard")}
          </Button>
          <Button
            variant="primary"
            onClick={() => void viewModel.save()}
            disabled={viewModel.isSaving}
          >
            {text(viewModel.isSaving ? "routes.saving" : "routes.save")}
          </Button>
        </div>
      </div>
    </div>
  ) : null;
  const view = (
    <>
      {feedback}
      {bar}
    </>
  );

  return view;
}

export { RoutesScreen };
