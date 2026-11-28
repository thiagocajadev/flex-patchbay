import { Check, ChevronDown, KeyRound } from "lucide-react";
import type { SettingsPage } from "@/api/api.contract.ts";
import { Alert } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { useText } from "@/i18n/language.context.tsx";
import type { TextKey } from "@/i18n/text.en.ts";
import type { TextParams } from "@/i18n/text.format.ts";
import { cn } from "@/lib/ui.classes.ts";
import { ProblemAlert } from "@/shell/screen.frame.tsx";
import {
  LocalProviderControls,
  LocalProviderNote,
  LocalProviderProblem,
} from "./provider.local.tsx";
import { ProviderMark } from "./provider.mark.tsx";
import type { KeyFieldView, ProviderRowView } from "./providers.view.ts";
import { CHECK_TITLES, CHECK_TONES, MODEL_LABELS } from "./providers.view.ts";
import {
  type KeyFeedback,
  useKeyFormVM,
  useLocalProviderVM,
  usePaidGuardVM,
} from "./providers.vm.ts";

type TextLookup = (key: TextKey, params?: TextParams) => string;

type ProviderRowProps = {
  row: ProviderRowView;
  isOpen: boolean;
  onToggle: (providerId: string) => void;
  applyPage: (page: SettingsPage) => void;
  overrides: SettingsPage["overrides"];
};

function ProviderRow({ row, isOpen, onToggle, applyPage, overrides }: ProviderRowProps) {
  const { text } = useText();
  const panelId = `provider-${row.id}`;
  // why: hooks run on every row, so the local view-model exists even where its controls are not drawn
  const local = useLocalProviderVM(row, overrides, applyPage);
  const view = (
    <li className="flex flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <div className="flex min-w-0 flex-[1_1_16rem] flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <ProviderMark id={row.id} label={row.label} />
            <span className="font-medium">{row.label}</span>
            <code className="font-mono text-xs text-muted-foreground">{row.id}</code>
          </div>
          <span className="text-xs text-muted-foreground">
            {text(row.protocolLabel)} ·{" "}
            {text(row.modelCount === 1 ? "providers.modelsOne" : "providers.models", {
              count: row.modelCount,
            })}
          </span>
        </div>
        <div className="flex flex-none flex-wrap items-center gap-2">
          {row.isCustom ? <Badge>{text("providers.custom")}</Badge> : null}
          <Badge>{text(row.tierLabel)}</Badge>
          {row.isLocal ? <LocalProviderControls row={row} viewModel={local} /> : null}
          {!row.isLocal && row.isReady ? (
            <Badge tone="success">
              <Check aria-hidden />
              {text("providers.keySet")}
            </Badge>
          ) : null}
          {row.isLocal ? null : (
            <Button
              size="small"
              variant={row.isReady ? "ghost" : "secondary"}
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => onToggle(row.id)}
            >
              {row.isReady || isOpen ? null : <KeyRound aria-hidden />}
              {isOpen
                ? text("providers.close")
                : text(row.isReady ? "providers.changeKey" : "providers.setKey")}
              <ChevronDown
                aria-hidden
                className={cn("transition-transform", isOpen ? "rotate-180" : "")}
              />
            </Button>
          )}
        </div>
      </div>
      {row.isLocal ? <LocalProviderNote /> : null}
      {row.isLocal ? <LocalProviderProblem viewModel={local} /> : null}
      {isOpen ? (
        <div id={panelId} className="border-t border-border bg-muted/50 px-4 py-4">
          <KeyForm row={row} applyPage={applyPage} />
          {row.isPaid ? (
            <PaidGuardForm row={row} overrides={overrides} applyPage={applyPage} />
          ) : null}
        </div>
      ) : null}
    </li>
  );

  return view;
}

function KeyForm({
  row,
  applyPage,
}: {
  row: ProviderRowView;
  applyPage: (page: SettingsPage) => void;
}) {
  const { text } = useText();
  const viewModel = useKeyFormVM(row, applyPage);
  const fields = row.variables.map((variable) => {
    const inputId = `${row.id}-${variable.name}`;
    const helpId = `${inputId}-help`;
    const field = (
      <div key={variable.name} className="flex flex-col gap-1.5">
        <Label htmlFor={inputId} className="font-mono text-xs">
          {variable.name}
        </Label>
        <Input
          id={inputId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={text("providers.keyPlaceholder")}
          value={viewModel.values[variable.name] ?? ""}
          onChange={(event) => viewModel.change(variable.name, event.target.value)}
          aria-describedby={helpId}
          className="max-w-md font-mono"
        />
        <p id={helpId} className="text-xs text-muted-foreground">
          {describeStoredKey(variable, text)}
        </p>
      </div>
    );

    return field;
  });
  const keyName = row.variables[0]?.name ?? "";
  const view = (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void viewModel.save();
      }}
    >
      {fields}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" disabled={viewModel.isSaving}>
          {text(viewModel.isSaving ? "providers.saving" : "providers.save")}
        </Button>
        <Button onClick={() => void viewModel.test()} disabled={viewModel.isTesting}>
          {text(viewModel.isTesting ? "providers.testing" : "providers.test")}
        </Button>
        {viewModel.hasSavedKey ? (
          <Button
            variant="destructive"
            className="sm:ml-auto"
            onClick={() => void viewModel.remove()}
            disabled={viewModel.isRemoving}
          >
            {text("providers.removeKey")}
          </Button>
        ) : null}
      </div>
      {viewModel.isConfirmingRemove ? (
        <Alert tone="warning" title={text("providers.removeKeyConfirm", { name: keyName })} />
      ) : null}
      <KeyFeedbackView feedback={viewModel.feedback} />
    </form>
  );

  return view;
}

// why: a paid provider answers only after this opt-in, so a free-tier chain never spends money by surprise (Epic 6 SPEC)
function PaidGuardForm({
  row,
  overrides,
  applyPage,
}: {
  row: ProviderRowView;
  overrides: SettingsPage["overrides"];
  applyPage: (page: SettingsPage) => void;
}) {
  const { text } = useText();
  const viewModel = usePaidGuardVM(row, overrides, applyPage);
  const allowId = `${row.id}-allow-paid`;
  const capId = `${row.id}-daily-cap`;
  const capHelpId = `${capId}-help`;
  const capErrorId = `${capId}-error`;
  const helpId = `${row.id}-paid-help`;
  const feedback = viewModel.feedback;
  const isCapInvalid = feedback?.kind === "invalid-cap";
  const notice =
    feedback === undefined ? null : feedback.kind === "problem" ? (
      <ProblemAlert problem={feedback.problem} title={text("state.saveFailed")} />
    ) : feedback.kind === "invalid-cap" ? (
      <div id={capErrorId}>
        <Alert tone="warning" title={text("providers.paidCapInvalid")} />
      </div>
    ) : (
      <Alert tone="success" title={text("providers.paidSaved")} />
    );
  const view = (
    <form
      className="mt-4 flex flex-col gap-4 border-t border-border pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        void viewModel.save();
      }}
    >
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">{text("providers.paidTitle")}</legend>
        <p id={helpId} className="text-xs text-muted-foreground">
          {text("providers.paidHelp")}
        </p>
      </fieldset>
      <div className="flex items-center gap-2">
        <input
          id={allowId}
          type="checkbox"
          aria-describedby={helpId}
          className="size-4 accent-primary"
          checked={viewModel.form.allowPaid}
          onChange={(event) => viewModel.change({ allowPaid: event.target.checked })}
        />
        <Label htmlFor={allowId}>{text("providers.paidAllow")}</Label>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={capId}>{text("providers.paidCap")}</Label>
        <Input
          id={capId}
          inputMode="numeric"
          autoComplete="off"
          placeholder={text("providers.paidCapPlaceholder")}
          value={viewModel.form.dailyCap}
          onChange={(event) => viewModel.change({ dailyCap: event.target.value })}
          aria-describedby={isCapInvalid ? `${capHelpId} ${capErrorId}` : capHelpId}
          aria-invalid={isCapInvalid}
          className="max-w-40 font-mono"
        />
        <p id={capHelpId} className="text-xs text-muted-foreground">
          {text("providers.paidCapHelp")}
        </p>
      </div>
      <div>
        <Button type="submit" disabled={viewModel.isSaving}>
          {text(viewModel.isSaving ? "providers.saving" : "providers.paidSave")}
        </Button>
      </div>
      {notice}
    </form>
  );

  return view;
}

// why: a saved key shows its masked tail and where it lives, never its value (Epic 6 SPEC)
function describeStoredKey(field: KeyFieldView, text: TextLookup): string {
  if (!field.isSet) {
    return text("providers.keyHelp");
  }

  const saved =
    field.hint === undefined
      ? text("providers.keyStoredShort")
      : text("providers.keyStored", { hint: field.hint });
  const described =
    field.sourceLabel === undefined ? saved : `${saved} · ${text(field.sourceLabel)}`;

  return described;
}

function KeyFeedbackView({ feedback }: { feedback: KeyFeedback | undefined }) {
  const { text } = useText();

  if (feedback === undefined) {
    return null;
  }

  if (feedback.kind === "problem") {
    const problem = <ProblemAlert problem={feedback.problem} title={text("state.saveFailed")} />;

    return problem;
  }

  if (feedback.kind === "need-value") {
    const needValue = <Alert tone="warning" title={text("providers.needValue")} />;

    return needValue;
  }

  if (feedback.kind !== "check") {
    const done = (
      <Alert
        tone="success"
        title={text(feedback.kind === "saved" ? "providers.saved" : "providers.removed")}
      />
    );

    return done;
  }

  const { check } = feedback;
  const checked = (
    <Alert tone={CHECK_TONES[check.key]} title={text(CHECK_TITLES[check.key])}>
      {check.detail === undefined ? null : <p>{check.detail}</p>}
      <ul className="mt-1 grid gap-x-4 gap-y-0.5 text-xs sm:grid-cols-[minmax(0,1fr)_auto]">
        {check.models.map((model) => (
          <li key={model.id} className="contents">
            <code className="truncate font-mono">{model.id}</code>
            <span>{text(MODEL_LABELS[model.status])}</span>
          </li>
        ))}
      </ul>
    </Alert>
  );

  return checked;
}

export { ProviderRow };
