import { ChevronDown, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Select } from "@/components/ui/select.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { EntryActions } from "./routes.priority.tsx";
import { AUTOMATIC, describeNotReady, type EntryDraft, type RouteDraft } from "./routes.view.ts";
import type { RoutesViewModel } from "./routes.vm.ts";

function AdvancedRoutes({ viewModel }: { viewModel: RoutesViewModel }) {
  const { text } = useText();
  const modelLists = viewModel.providers.map((provider) => (
    <datalist key={provider.id} id={`models-${provider.id}`}>
      {provider.models.map((model) => (
        <option key={model} value={model} />
      ))}
    </datalist>
  ));
  const view = (
    // why: a section that folds is still a card like the others, and its chevron turns like a provider row's, instead of the browser's own triangle
    <details className="group rounded-lg border border-border bg-card text-card-foreground shadow-sm dark:shadow-none">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
        <h2 className="text-base font-semibold">
          {text("routes.advanced", { count: viewModel.advanced.length })}
        </h2>
        <ChevronDown
          aria-hidden
          className="size-4 flex-none text-muted-foreground transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="flex flex-col gap-4 border-t border-border p-4">
        <p className="text-sm text-muted-foreground">{text("routes.advancedHelp")}</p>
        {modelLists}
        {viewModel.advanced.map((draft) => (
          <RouteCard key={draft.key} draft={draft} viewModel={viewModel} />
        ))}
        <div>
          <Button onClick={viewModel.addRoute}>
            <Plus aria-hidden />
            {text("routes.addRoute")}
          </Button>
        </div>
      </div>
    </details>
  );

  return view;
}

function RouteCard({ draft, viewModel }: { draft: RouteDraft; viewModel: RoutesViewModel }) {
  const { text } = useText();
  const nameId = `${draft.key}-name`;
  const isConfirming = viewModel.confirmingKey === draft.key;
  const view = (
    <div className="flex flex-col gap-4 rounded-md border border-border bg-muted/60 p-4">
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
    </div>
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
  const notReady = describeNotReady(
    viewModel.providers.find((candidate) => candidate.id === entry.provider),
  );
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
            model: AUTOMATIC,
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
        placeholder={text("routes.automatic")}
        onChange={(event) =>
          viewModel.updateEntry(routeKey, entry.key, { model: event.target.value })
        }
        className="min-w-0 flex-[1_1_8rem] font-mono"
      />
      {isReady ? null : (
        <Badge tone="warning" title={text(notReady.help)}>
          {text(notReady.badge)}
          <span className="sr-only">{text(notReady.help)}</span>
        </Badge>
      )}
      <EntryActions
        routeKey={routeKey}
        entryKey={entry.key}
        position={position}
        count={count}
        viewModel={viewModel}
      />
    </li>
  );

  return view;
}

export { AdvancedRoutes };
