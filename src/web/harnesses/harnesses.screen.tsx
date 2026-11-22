import { Info } from "lucide-react";
import type { HarnessView } from "@/api/api.contract.ts";
import { useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { Alert } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Select } from "@/components/ui/select.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { LoadError, LoadingRows, ProblemAlert, ScreenFrame } from "@/shell/screen.frame.tsx";
import { STATE_LABELS, STATE_TONES } from "./harnesses.view.ts";
import { type HarnessFeedback, useHarnessCardVM, useHarnessesVM } from "./harnesses.vm.ts";

function HarnessesScreen() {
  const { text } = useText();
  const viewModel = useHarnessesVM();
  const body = viewModel.isLoading ? (
    <LoadingRows count={3} />
  ) : viewModel.error !== undefined ? (
    <LoadError problem={viewModel.error} onRetry={viewModel.reload} />
  ) : (
    <div className="flex flex-col gap-6">
      {viewModel.views.map((view) => (
        <HarnessCard
          key={view.id}
          view={view}
          choices={viewModel.choices}
          replaceView={viewModel.replaceView}
        />
      ))}
    </div>
  );
  const view = (
    <ScreenFrame title={text("harnesses.title")} description={text("harnesses.description")}>
      {body}
    </ScreenFrame>
  );

  return view;
}

type HarnessCardProps = {
  view: HarnessView;
  choices: readonly string[];
  replaceView: (view: HarnessView) => void;
};

function HarnessCard({ view, choices, replaceView }: HarnessCardProps) {
  const { text } = useText();
  const card = useHarnessCardVM(view, choices, replaceView);
  const selectId = `${view.id}-model`;
  const helpId = `${selectId}-help`;
  const titleId = `${view.id}-title`;
  const options = [
    ...(view.needsModel ? [] : [{ value: "", label: text("harnesses.modelKeep") }]),
    ...choices.map((choice) => ({ value: choice, label: choice })),
  ];
  const result = (
    <section aria-labelledby={titleId}>
      <Card className="flex flex-col gap-5 p-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h2 id={titleId} className="text-base font-semibold">
            {view.name}
          </h2>
          <Badge tone={STATE_TONES[view.state]}>{text(STATE_LABELS[view.state])}</Badge>
        </header>
        <dl className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">{text("harnesses.file")}</dt>
          {view.files.map((file) => (
            <dd key={file} className="break-all font-mono text-xs">
              {file}
            </dd>
          ))}
        </dl>
        {view.detail === undefined ? null : (
          <Alert tone="destructive" title={text("harnesses.unreadable")}>
            <p>{view.detail}</p>
          </Alert>
        )}
        {view.id === "claude-code" ? (
          <p className="flex gap-2 text-xs text-muted-foreground">
            <Info aria-hidden className="mt-0.5 size-3.5 flex-none" />
            {text("harnesses.claudeNote")}
          </p>
        ) : null}
        {card.canConnect ? (
          <div className="flex max-w-sm flex-col gap-1.5">
            <Label htmlFor={selectId}>{text("harnesses.model")}</Label>
            <Select
              id={selectId}
              value={card.model}
              aria-describedby={helpId}
              onChange={(event) => card.chooseModel(event.target.value)}
            >
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            <p id={helpId} className="text-xs text-muted-foreground">
              {text("harnesses.modelHelp")}
            </p>
          </div>
        ) : (
          <Alert tone="warning" title={text("harnesses.noRoutes")} />
        )}
        {card.canConnect ? (
          <HarnessPreview key={card.model} harnessId={view.id} model={card.modelForRequest} />
        ) : null}
        {view.runHint === undefined ? null : (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground">{text("harnesses.codexRun")}</span>
            <code className="w-fit rounded-md bg-muted px-2.5 py-1.5 font-mono text-xs">
              {view.runHint}
            </code>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            disabled={!card.canConnect || card.isBusy || view.state === "unreadable"}
            onClick={() => void card.connect()}
          >
            {text(
              card.isConnecting
                ? "harnesses.connecting"
                : view.state === "connected"
                  ? "harnesses.reconnect"
                  : "harnesses.connect",
            )}
          </Button>
          {card.isLinked ? (
            <Button
              variant="destructive"
              disabled={card.isBusy}
              onClick={() => void card.disconnect()}
            >
              {text(card.isConfirming ? "harnesses.disconnectConfirm" : "harnesses.disconnect")}
            </Button>
          ) : null}
        </div>
        <HarnessFeedbackView feedback={card.feedback} name={view.name} />
      </Card>
    </section>
  );

  return result;
}

function HarnessPreview({ harnessId, model }: { harnessId: string; model: string | undefined }) {
  const { text } = useText();
  const preview = useApi(() => settingsApi.previewHarness(harnessId, model));
  const hasManyFiles = (preview.data?.length ?? 0) > 1;
  const files =
    preview.data === undefined && preview.error !== undefined ? (
      <LoadError problem={preview.error} onRetry={preview.reload} />
    ) : preview.data === undefined ? (
      <Skeleton className="h-24 w-full" />
    ) : (
      preview.data.map((file) => (
        <figure key={file.file} className="flex flex-col gap-1">
          {hasManyFiles ? (
            <figcaption className="break-all font-mono text-xs text-muted-foreground">
              {file.file}
            </figcaption>
          ) : null}
          <pre className="overflow-x-auto rounded-md border border-border bg-muted p-3 font-mono text-xs leading-relaxed">
            {file.text}
          </pre>
        </figure>
      ))
    );
  const view = (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{text("harnesses.preview")}</span>
      {files}
    </div>
  );

  return view;
}

function HarnessFeedbackView({
  feedback,
  name,
}: {
  feedback: HarnessFeedback | undefined;
  name: string;
}) {
  const { text } = useText();

  if (feedback === undefined) {
    return null;
  }

  if (feedback.kind === "problem") {
    const problem = <ProblemAlert problem={feedback.problem} title={text("state.saveFailed")} />;

    return problem;
  }

  const done = (
    <Alert
      tone="success"
      title={text(
        feedback.kind === "connected" ? "harnesses.connectedDone" : "harnesses.disconnectedDone",
        { name },
      )}
    />
  );

  return done;
}

export { HarnessesScreen };
