import { Check, ChevronDown, KeyRound, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import type { SettingsPage } from "@/api/api.contract.ts";
import { Alert } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Switch } from "@/components/ui/switch.tsx";
import { useText } from "@/i18n/language.context.tsx";
import type { TextKey } from "@/i18n/text.en.ts";
import type { TextParams } from "@/i18n/text.format.ts";
import { cn } from "@/lib/ui.classes.ts";
import { ProblemAlert } from "@/shell/screen.frame.tsx";
import { LocalProviderPanel, LocalProviderProblem } from "./provider.local.tsx";
import { ProviderMark } from "./provider.mark.tsx";
import type { KeyFieldView, ProviderPanel, ProviderRowView } from "./providers.view.ts";
import { CHECK_TITLES, CHECK_TONES, MODEL_LABELS } from "./providers.view.ts";
import {
  type KeyFeedback,
  useKeyFormVM,
  useLocalProviderVM,
  usePaidGuardVM,
} from "./providers.vm.ts";

type TextLookup = (key: TextKey, params?: TextParams) => string;

// why: on wide screens every row shares one grid, so readiness, paid use and the action sit in the same columns down the list
const ROW_GRID = "lg:grid lg:grid-cols-[minmax(0,1fr)_8rem_11rem_10rem] lg:items-center lg:gap-4";

type ProviderRowProps = {
  row: ProviderRowView;
  openPanel: ProviderPanel | undefined;
  onToggle: (panel: ProviderPanel) => void;
  applyPage: (page: SettingsPage) => void;
  overrides: SettingsPage["overrides"];
};

type PanelButtonProps = {
  label: string;
  panelId: string;
  isOpen: boolean;
  onClick: () => void;
  variant: "secondary" | "ghost";
  icon?: ReactNode;
};

// why: each subject of a row opens its own panel, one at a time on the page, so the key never shares a panel with paid use (Providers UX SPEC)
function ProviderRow({ row, openPanel, onToggle, applyPage, overrides }: ProviderRowProps) {
  const { text } = useText();
  const panelId = `provider-${row.id}-${openPanel ?? "none"}`;
  // why: hooks run on every row, so the local view-model exists even where its controls are not drawn
  const local = useLocalProviderVM(row, overrides, applyPage);
  const actionPanel: ProviderPanel = row.isLocal ? "details" : "key";
  const view = (
    <li className="flex flex-col">
      <div className={cn("flex flex-col gap-3 px-4 py-3", ROW_GRID)}>
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <ProviderMark id={row.id} label={row.label} />
            <span className="font-medium">{row.label}</span>
            {row.isCustom ? <Badge>{text("providers.custom")}</Badge> : null}
          </div>
          <span className="text-xs text-muted-foreground">
            <code className="font-mono">{row.id}</code> · {text(row.protocolLabel)} ·{" "}
            {text(row.modelCount === 1 ? "providers.modelsOne" : "providers.models", {
              count: row.modelCount,
            })}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:contents">
          <div className="lg:justify-self-start">
            <ReadinessBadge row={row} />
          </div>
          <div className={row.isPaid ? "lg:w-full" : "hidden lg:block"}>
            {row.isPaid ? (
              <PanelButton
                label={text(row.allowPaid ? "providers.paidEnabled" : "providers.paidEnable")}
                panelId={panelId}
                isOpen={openPanel === "paid"}
                onClick={() => onToggle("paid")}
                variant="ghost"
                icon={
                  row.allowPaid && row.isReady ? (
                    <Check aria-hidden className="text-success-ink" />
                  ) : null
                }
              />
            ) : null}
          </div>
          <div className="lg:w-full">
            <PanelButton
              label={text(describeAction(row))}
              panelId={panelId}
              isOpen={openPanel === actionPanel}
              onClick={() => onToggle(actionPanel)}
              variant="secondary"
              icon={row.isLocal ? <SlidersHorizontal aria-hidden /> : <KeyRound aria-hidden />}
            />
          </div>
        </div>
      </div>
      {row.isLocal ? <LocalProviderProblem viewModel={local} /> : null}
      {openPanel === undefined ? null : (
        <div id={panelId} className="border-t border-border bg-muted/60 px-4 py-4">
          {openPanel === "key" ? <KeyForm row={row} applyPage={applyPage} /> : null}
          {openPanel === "paid" ? (
            <PaidGuardForm row={row} overrides={overrides} applyPage={applyPage} />
          ) : null}
          {openPanel === "details" ? <LocalProviderPanel row={row} viewModel={local} /> : null}
        </div>
      )}
    </li>
  );

  return view;
}

// why: every row says one readiness fact in the same column: a key saved or missing, a local runtime on or off
function ReadinessBadge({ row }: { row: ProviderRowView }) {
  const { text } = useText();
  const readyKey: TextKey = row.isLocal ? "providers.localActive" : "providers.keySet";
  const waitingKey: TextKey = row.isLocal ? "providers.localInactive" : "providers.keyMissing";
  const badge = row.isReady ? (
    <Badge tone="success">
      <Check aria-hidden />
      {text(readyKey)}
    </Badge>
  ) : (
    <Badge>{text(waitingKey)}</Badge>
  );

  return badge;
}

function describeAction(row: ProviderRowView): TextKey {
  const action: TextKey = row.isLocal
    ? "providers.localManage"
    : row.isReady
      ? "providers.changeKey"
      : "providers.setKey";

  return action;
}

// why: the label stays put while the panel opens, so only the chevron says the state and the header never shifts; on wide screens it fills its column so every row's buttons line up
function PanelButton({ label, panelId, isOpen, onClick, variant, icon }: PanelButtonProps) {
  const view = (
    <Button
      size="small"
      variant={variant}
      aria-expanded={isOpen}
      aria-controls={isOpen ? panelId : undefined}
      onClick={onClick}
      className="lg:w-full lg:justify-start"
    >
      {icon}
      {label}
      <ChevronDown
        aria-hidden
        className={cn("transition-transform lg:ml-auto", isOpen ? "rotate-180" : "")}
      />
    </Button>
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
      className="flex flex-col gap-4"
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
      <div className="flex items-center gap-3">
        <Switch
          id={allowId}
          isOn={viewModel.form.allowPaid}
          aria-describedby={helpId}
          onChange={(isOn) => viewModel.change({ allowPaid: isOn })}
        />
        <Label htmlFor={allowId}>{text("providers.paidAllow")}</Label>
      </div>
      {row.isReady ? null : <Alert tone="info" title={text("providers.paidNeedsKey")} />}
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

// why: a saved key shows its masked tail, where it lives and which host it goes to, never its value (Epic 6 SPEC, key binding SPEC)
function describeStoredKey(field: KeyFieldView, text: TextLookup): string {
  if (!field.isSet) {
    return text("providers.keyHelp");
  }

  if (field.isUnbound) {
    const unbound =
      field.savedFor.length === 0
        ? text("providers.keyUnboundNowhere")
        : text("providers.keyUnbound", { hosts: field.savedFor.join(", ") });

    return unbound;
  }

  const stored =
    field.hint === undefined
      ? text("providers.keyStoredShort")
      : text("providers.keyStored", { hint: field.hint });
  const saved =
    field.hosts.length === 0
      ? stored
      : `${stored} ${text("providers.keyHosts", { hosts: field.hosts.join(", ") })}`;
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
