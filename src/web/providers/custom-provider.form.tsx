import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import type { SettingsPage } from "@/api/api.contract.ts";
import { Button } from "@/components/ui/button.tsx";
import { Disclosure } from "@/components/ui/disclosure.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Select } from "@/components/ui/select.tsx";
import { useText } from "@/i18n/language.context.tsx";
import type { TextKey } from "@/i18n/text.en.ts";
import { ProblemAlert } from "@/shell/screen.frame.tsx";
import { countReadyProviders } from "./providers.filter.ts";
import type { CustomProviderForm, ProviderRowView } from "./providers.view.ts";
import { useCustomProviderVM } from "./providers.vm.ts";

type CustomProvidersProps = {
  rows: ProviderRowView[];
  isOpenAtStart: boolean;
  takenIds: readonly string[];
  overrides: SettingsPage["overrides"];
  applyPage: (page: SettingsPage) => void;
};

const FIELD_LABELS: Readonly<Record<keyof CustomProviderForm, TextKey>> = {
  id: "providers.fieldId",
  label: "providers.fieldLabel",
  protocol: "providers.fieldProtocol",
  baseUrl: "providers.fieldBaseUrl",
  keyVariable: "providers.fieldKeyVariable",
  models: "providers.fieldModels",
  tier: "providers.fieldTier",
};

const FIELD_HELP: Partial<Record<keyof CustomProviderForm, TextKey>> = {
  id: "providers.fieldIdHelp",
  baseUrl: "providers.fieldBaseUrlHelp",
  keyVariable: "providers.fieldKeyVariableHelp",
  models: "providers.fieldModelsHelp",
};

function CustomProviders(props: CustomProvidersProps) {
  const { rows, takenIds, overrides, applyPage } = props;
  const { text } = useText();
  const viewModel = useCustomProviderVM(overrides, takenIds, applyPage);
  const list =
    rows.length === 0 ? (
      <p className="text-muted-foreground">{text("providers.customEmpty")}</p>
    ) : (
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {row.label} <code className="font-mono text-xs text-muted-foreground">{row.id}</code>
            </span>
            <Button
              size="small"
              variant="destructive"
              onClick={() => void viewModel.remove(row.id)}
              disabled={viewModel.isSaving}
            >
              {viewModel.confirmingId === row.id
                ? text("providers.customRemoveConfirm", { name: row.label })
                : text("providers.customRemove")}
            </Button>
          </li>
        ))}
      </ul>
    );
  const view = (
    <section aria-labelledby="custom-providers-title">
      <Disclosure
        isOpenAtStart={props.isOpenAtStart}
        bodyClassName="flex flex-col gap-4 p-4"
        summary={
          <>
            <h2 id="custom-providers-title" className="text-base font-semibold">
              {text("providers.customTitle")}
            </h2>
            <span className="ml-auto text-xs text-muted-foreground">
              {rows.length === 0
                ? text("providers.groupNone")
                : text("providers.groupReady", {
                    ready: countReadyProviders(rows),
                    total: rows.length,
                  })}
            </span>
          </>
        }
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <p className="text-muted-foreground">{text("providers.customDescription")}</p>
          {viewModel.isOpen ? null : (
            <Button onClick={viewModel.open}>
              <Plus aria-hidden />
              {text("providers.customAdd")}
            </Button>
          )}
        </div>
        {list}
        {viewModel.feedback?.kind === "problem" ? (
          <ProblemAlert problem={viewModel.feedback.problem} title={text("state.saveFailed")} />
        ) : null}
        {viewModel.isOpen ? <CustomProviderFields viewModel={viewModel} /> : null}
      </Disclosure>
    </section>
  );

  return view;
}

function CustomProviderFields({
  viewModel,
}: {
  viewModel: ReturnType<typeof useCustomProviderVM>;
}) {
  const { text } = useText();
  const invalidField =
    viewModel.feedback?.kind === "invalid" ? viewModel.feedback.field : undefined;
  const errorText =
    viewModel.feedback?.kind === "invalid" && viewModel.feedback.isTaken
      ? text("providers.idTaken")
      : invalidField === undefined
        ? undefined
        : text(FIELD_HELP[invalidField] ?? "providers.required");
  // why: the error replaces the help text in the same slot, so the row keeps its height and the field's description points at it
  const field = (name: keyof CustomProviderForm, control: ReactNode) => {
    const help = FIELD_HELP[name];
    const isInvalid = invalidField === name;
    const slot = isInvalid ? (
      <p id={`custom-${name}-help`} className="text-xs text-destructive-ink">
        {errorText}
      </p>
    ) : help === undefined ? null : (
      <p id={`custom-${name}-help`} className="text-xs text-muted-foreground">
        {text(help)}
      </p>
    );
    const row = (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`custom-${name}`}>{text(FIELD_LABELS[name])}</Label>
        {control}
        {slot}
      </div>
    );

    return row;
  };
  const textInput = (
    name: "id" | "label" | "baseUrl" | "keyVariable" | "models",
    isCode = false,
  ) => (
    <Input
      id={`custom-${name}`}
      value={viewModel.form[name]}
      onChange={(event) => viewModel.change(name, event.target.value)}
      aria-invalid={invalidField === name}
      aria-describedby={
        FIELD_HELP[name] !== undefined || invalidField === name ? `custom-${name}-help` : undefined
      }
      spellCheck={false}
      className={isCode ? "font-mono" : undefined}
    />
  );
  const view = (
    <div className="rounded-md border border-border bg-muted/60 p-4">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void viewModel.add();
        }}
      >
        <p className="text-xs text-muted-foreground">{text("providers.required")}</p>
        <div className="grid gap-4 md:grid-cols-2">
          {field("id", textInput("id", true))}
          {field("label", textInput("label"))}
          {field("baseUrl", textInput("baseUrl", true))}
          {field("keyVariable", textInput("keyVariable", true))}
          <div className="md:col-span-2">{field("models", textInput("models", true))}</div>
          {field(
            "protocol",
            <Select
              id="custom-protocol"
              value={viewModel.form.protocol}
              onChange={(event) =>
                viewModel.change(
                  "protocol",
                  event.target.value === "anthropic-messages"
                    ? "anthropic-messages"
                    : "openai-chat",
                )
              }
            >
              <option value="openai-chat">{text("providers.protocolOpenAi")}</option>
              <option value="openai-responses">{text("providers.protocolOpenAiResponses")}</option>
              <option value="anthropic-messages">{text("providers.protocolAnthropic")}</option>
            </Select>,
          )}
          {field(
            "tier",
            <Select
              id="custom-tier"
              value={viewModel.form.tier}
              onChange={(event) =>
                viewModel.change("tier", event.target.value === "paid" ? "paid" : "free")
              }
            >
              <option value="free">{text("providers.tierFree")}</option>
              <option value="paid">{text("providers.tierPaid")}</option>
            </Select>,
          )}
        </div>
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={viewModel.isSaving}>
            {text(viewModel.isSaving ? "providers.saving" : "providers.customAdd")}
          </Button>
          <Button variant="ghost" onClick={viewModel.close}>
            {text("providers.close")}
          </Button>
        </div>
      </form>
    </div>
  );

  return view;
}

export { CustomProviders };
