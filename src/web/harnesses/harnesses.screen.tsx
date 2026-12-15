import { Info } from "lucide-react";
import type { HarnessView, OfferedModel } from "@/api/api.contract.ts";
import { useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { Alert } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Disclosure } from "@/components/ui/disclosure.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Select } from "@/components/ui/select.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { LoadError, LoadingRows, ProblemAlert, ScreenFrame } from "@/shell/screen.frame.tsx";
import {
  DONE_TEXTS,
  groupModelChoices,
  isHarnessOpenAtStart,
  STATE_LABELS,
  STATE_TONES,
} from "./harnesses.view.ts";
import {
  type HarnessFeedback,
  useAccessTokenVM,
  useHarnessCardVM,
  useHarnessesVM,
} from "./harnesses.vm.ts";

function HarnessesScreen() {
  const { text } = useText();
  const viewModel = useHarnessesVM();
  const body = viewModel.isLoading ? (
    <LoadingRows count={3} />
  ) : viewModel.error !== undefined ? (
    <LoadError problem={viewModel.error} onRetry={viewModel.reload} />
  ) : (
    <div className="flex flex-col gap-3">
      <AccessTokenCard />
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

function AccessTokenCard() {
  const { text } = useText();
  const token = useAccessTokenVM();

  if (token.error !== undefined) {
    const failed = (
      <div className="flex flex-col items-start gap-3">
        <ProblemAlert problem={token.error} title={text("harnesses.tokenLoadFailed")} />
        <Button onClick={token.reload}>{text("state.retry")}</Button>
      </div>
    );

    return failed;
  }

  const card = (
    <Card className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-base font-semibold">{text("harnesses.tokenTitle")}</h2>
        <p className="text-sm text-muted-foreground">{text("harnesses.tokenHelp")}</p>
      </div>
      <div className="flex items-center gap-2">
        <code className="rounded-md bg-muted px-2.5 py-1.5 font-mono text-xs">
          {token.hint ?? "…"}
        </code>
        <Button disabled={token.hint === undefined} onClick={() => void token.copy()}>
          {text(token.copyState === "copied" ? "harnesses.tokenCopied" : "harnesses.tokenCopy")}
        </Button>
      </div>
      <p aria-live="polite" className="basis-full text-xs text-muted-foreground empty:hidden">
        {token.copyState === "failed" ? text("harnesses.tokenCopyFailed") : ""}
      </p>
    </Card>
  );

  return card;
}

type HarnessCardProps = {
  view: HarnessView;
  choices: readonly OfferedModel[];
  replaceView: (view: HarnessView) => void;
};

function HarnessCard({ view, choices, replaceView }: HarnessCardProps) {
  const { text } = useText();
  const card = useHarnessCardVM(view, choices, replaceView);
  const selectId = `${view.id}-model`;
  const helpId = `${selectId}-help`;
  const titleId = `${view.id}-title`;
  const groups = groupModelChoices(choices);
  const isCredential = view.storage === "credential";
  // why: Retranca calls only 127.0.0.1:4180, so a proxy elsewhere neither writes nor deletes the token of the one there
  const isElsewhere = isCredential && view.state === "other-address";
  const result = (
    <section aria-labelledby={titleId}>
      <Disclosure
        isOpenAtStart={isHarnessOpenAtStart(view)}
        bodyClassName="flex flex-col gap-4 p-4"
        summary={
          <>
            <h2 id={titleId} className="text-base font-semibold">
              {view.name}
            </h2>
            {view.model === undefined ? null : (
              <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
                {view.model}
              </span>
            )}
            <Badge className="ml-auto" tone={STATE_TONES[view.state]}>
              {text(STATE_LABELS[view.state])}
            </Badge>
          </>
        }
      >
        <dl className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">
            {text(isCredential ? "harnesses.storedIn" : "harnesses.file")}
          </dt>
          {view.files.map((file) => (
            <dd key={file} className="break-all font-mono text-xs">
              {file}
            </dd>
          ))}
        </dl>
        {view.detail === undefined ? null : (
          <Alert
            tone="destructive"
            title={text(isCredential ? "harnesses.credentialUnreadable" : "harnesses.unreadable")}
          >
            <p>{view.detail}</p>
          </Alert>
        )}
        {isCredential && view.state === "other-address" ? (
          <Alert tone="warning" title={text("harnesses.otherAddress")}>
            <p>{text("harnesses.retrancaAddress")}</p>
          </Alert>
        ) : null}
        {view.state === "outdated-setup" ? (
          <Alert tone="warning" title={text("harnesses.outdatedSetup")}>
            <p>{text("harnesses.outdatedSetupHelp")}</p>
          </Alert>
        ) : null}
        {view.id === "claude-code" ? (
          <p className="flex gap-2 text-xs text-muted-foreground">
            <Info aria-hidden className="mt-0.5 size-3.5 flex-none" />
            {text("harnesses.claudeNote")}
          </p>
        ) : null}
        {isCredential ? null : card.canConnect ? (
          <div className="flex max-w-sm flex-col gap-1.5">
            <Label htmlFor={selectId}>{text("harnesses.model")}</Label>
            <Select
              id={selectId}
              value={card.model}
              aria-describedby={helpId}
              onChange={(event) => card.chooseModel(event.target.value)}
            >
              {view.needsModel ? null : <option value="">{text("harnesses.modelKeep")}</option>}
              {groups.map((group) => (
                <optgroup key={group.labelKey} label={text(group.labelKey)}>
                  {group.models.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.label}
                    </option>
                  ))}
                </optgroup>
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
            disabled={!card.canConnect || card.isBusy || view.state === "unreadable" || isElsewhere}
            onClick={() => void card.connect()}
          >
            {text(
              card.isConnecting
                ? "harnesses.connecting"
                : view.state === "connected" ||
                    view.state === "outdated-token" ||
                    view.state === "outdated-setup"
                  ? "harnesses.reconnect"
                  : "harnesses.connect",
            )}
          </Button>
          {card.isLinked && !isElsewhere ? (
            <Button
              variant="destructive"
              disabled={card.isBusy}
              onClick={() => void card.disconnect()}
            >
              {text(card.isConfirming ? "harnesses.disconnectConfirm" : "harnesses.disconnect")}
            </Button>
          ) : null}
        </div>
        <HarnessFeedbackView
          feedback={card.feedback}
          name={view.name}
          isCredential={isCredential}
        />
      </Disclosure>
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
          {/* why: a scrolling region must take keyboard focus, or its hidden lines cannot be reached without a mouse */}
          <section
            aria-label={file.file}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll container needs focus to scroll by keyboard
            tabIndex={0}
            className="max-h-64 overflow-auto rounded-md border border-border bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <pre className="p-3 font-mono text-xs leading-relaxed">{file.text}</pre>
          </section>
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
  isCredential,
}: {
  feedback: HarnessFeedback | undefined;
  name: string;
  isCredential: boolean;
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
      title={text(DONE_TEXTS[isCredential ? "credential" : "file"][feedback.kind], { name })}
    />
  );

  return done;
}

export { HarnessesScreen };
