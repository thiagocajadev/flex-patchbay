import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { Alert } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Select } from "@/components/ui/select.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { ProviderMark } from "@/providers/provider.mark.tsx";
import { screenHref } from "@/shell/shell.navigation.ts";
import {
  AUTOMATIC,
  describeNotReady,
  type EntryDraft,
  listAddableProviders,
  listModelOptions,
  type RouteDraft,
} from "./routes.view.ts";
import type { RoutesViewModel } from "./routes.vm.ts";

const LINK_CLASS = "font-medium text-primary underline-offset-4 hover:underline";

function CatchAllCard({ viewModel }: { viewModel: RoutesViewModel }) {
  const { text } = useText();
  const draft = viewModel.catchAll;

  if (draft === undefined) {
    const empty = <CatchAllEmpty viewModel={viewModel} />;

    return empty;
  }

  const isConfirming = viewModel.confirmingKey === draft.key;
  const noReadyEntry = viewModel.hasReadyCatchAllEntry ? null : (
    <Alert tone="warning" title={text("routes.noReadyEntry")}>
      <a href={screenHref("providers")} className={LINK_CLASS}>
        {text("routes.goToProviders")}
      </a>
    </Alert>
  );
  const view = (
    <Card className="flex flex-col gap-4 p-4" aria-labelledby="catch-all-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-[1_1_16rem] flex-col gap-1">
          <h2 id="catch-all-title" className="text-base font-semibold">
            {text("routes.anyModel")}
          </h2>
          <p className="text-sm text-muted-foreground">{text("routes.anyModelHelp")}</p>
        </div>
        <Button
          size="small"
          variant="destructive"
          onClick={() => viewModel.askRemoveRoute(draft.key)}
        >
          {isConfirming ? text("routes.removeCatchAllConfirm") : text("routes.removeCatchAll")}
        </Button>
      </div>
      {noReadyEntry}
      <ol className="flex flex-col gap-2">
        {draft.chain.map((entry, position) => (
          <PriorityRow
            key={entry.key}
            routeKey={draft.key}
            entry={entry}
            position={position}
            count={draft.chain.length}
            viewModel={viewModel}
          />
        ))}
      </ol>
      <AddProvider draft={draft} viewModel={viewModel} />
    </Card>
  );

  return view;
}

function CatchAllEmpty({ viewModel }: { viewModel: RoutesViewModel }) {
  const { text } = useText();
  const action = viewModel.canProposeCatchAll ? (
    <Button variant="primary" onClick={viewModel.addCatchAll}>
      <Plus aria-hidden />
      {text("routes.addCatchAll")}
    </Button>
  ) : (
    <a href={screenHref("providers")} className={LINK_CLASS}>
      {text("routes.goToProviders")}
    </a>
  );
  const view = (
    <Card className="flex flex-col items-start gap-3 border-dashed p-6 shadow-none">
      <h2 className="text-base font-semibold">{text("routes.anyModel")}</h2>
      <p className="text-muted-foreground">
        {text(viewModel.canProposeCatchAll ? "routes.catchAllEmpty" : "routes.noReadyProvider")}
      </p>
      {action}
    </Card>
  );

  return view;
}

type PriorityRowProps = {
  routeKey: string;
  entry: EntryDraft;
  position: number;
  count: number;
  viewModel: RoutesViewModel;
};

function PriorityRow({ routeKey, entry, position, count, viewModel }: PriorityRowProps) {
  const { text } = useText();
  const number = position + 1;
  const modelId = `${entry.key}-model`;
  const provider = viewModel.providers.find((candidate) => candidate.id === entry.provider);
  const isReady = viewModel.readyIds.has(entry.provider);
  const notReady = describeNotReady(provider);
  const view = (
    <li
      className={`flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 ${isReady ? "" : "bg-muted/40"}`}
    >
      <span
        aria-hidden
        className="flex size-6 flex-none items-center justify-center rounded-full bg-muted font-mono text-xs text-muted-foreground"
      >
        {number}
      </span>
      <ProviderMark id={entry.provider} label={provider?.label ?? entry.provider} />
      <span className="min-w-0 flex-[1_1_8rem] truncate font-medium">
        <span className="sr-only">{text("routes.entryLabel", { position: number })}: </span>
        {provider?.label ?? entry.provider}
      </span>
      {isReady ? null : (
        <Badge tone="warning">
          <a href={screenHref("providers")} title={text(notReady.help)}>
            {text(notReady.badge)}
            <span className="sr-only">. {text(notReady.help)}</span>
          </a>
        </Badge>
      )}
      <label htmlFor={modelId} className="sr-only">
        {text("routes.model")}
      </label>
      <Select
        id={modelId}
        value={entry.model}
        onChange={(event) =>
          viewModel.updateEntry(routeKey, entry.key, { model: event.target.value })
        }
        className="w-auto min-w-0 flex-[1_1_12rem] font-mono"
      >
        <option value={AUTOMATIC}>{text("routes.automatic")}</option>
        {listModelOptions(provider, entry.model).map((model) => (
          <option key={model} value={model}>
            {model}
          </option>
        ))}
      </Select>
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

function AddProvider({ draft, viewModel }: { draft: RouteDraft; viewModel: RoutesViewModel }) {
  const { text } = useText();
  const addable = listAddableProviders(draft, viewModel.providers);
  const selectId = `${draft.key}-add`;

  if (addable.length === 0) {
    return null;
  }

  const chosen = addable.some((provider) => provider.id === viewModel.providerToAdd)
    ? viewModel.providerToAdd
    : "";
  const view = (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={selectId} className="text-xs font-medium text-muted-foreground">
        {text("routes.addProvider")}
      </label>
      <div className="flex flex-wrap gap-2">
        <Select
          id={selectId}
          value={chosen}
          onChange={(event) => viewModel.chooseProviderToAdd(event.target.value)}
          className="w-auto min-w-0 flex-[0_1_18rem]"
        >
          <option value="" disabled>
            {text("routes.chooseProvider")}
          </option>
          {addable.map((provider) => (
            <option key={provider.id} value={provider.id}>
              {viewModel.readyIds.has(provider.id)
                ? provider.label
                : text(describeNotReady(provider).option, { label: provider.label })}
            </option>
          ))}
        </Select>
        <Button
          aria-disabled={chosen === ""}
          onClick={() => viewModel.addChosenProvider(draft.key)}
        >
          <Plus aria-hidden />
          {text("routes.addProviderButton")}
        </Button>
      </div>
    </div>
  );

  return view;
}

type EntryActionsProps = {
  routeKey: string;
  entryKey: string;
  position: number;
  count: number;
  viewModel: RoutesViewModel;
};

function EntryActions({ routeKey, entryKey, position, count, viewModel }: EntryActionsProps) {
  const { text } = useText();
  const number = position + 1;
  const isFirst = position === 0;
  const isLast = position === count - 1;
  const view = (
    <div className="ml-auto flex flex-none gap-1">
      <Button
        size="icon"
        variant="ghost"
        className="size-8"
        aria-disabled={isFirst}
        aria-label={text("routes.moveUp", { position: number })}
        onClick={() => !isFirst && viewModel.moveEntry(routeKey, entryKey, -1)}
      >
        <ArrowUp aria-hidden />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className="size-8"
        aria-disabled={isLast}
        aria-label={text("routes.moveDown", { position: number })}
        onClick={() => !isLast && viewModel.moveEntry(routeKey, entryKey, 1)}
      >
        <ArrowDown aria-hidden />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className="size-8"
        aria-label={text("routes.removeEntry", { position: number })}
        onClick={() => viewModel.removeEntry(routeKey, entryKey)}
      >
        <X aria-hidden />
      </Button>
    </div>
  );

  return view;
}

export { CatchAllCard, EntryActions };
