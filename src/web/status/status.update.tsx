import { ArrowUpCircle, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type {
  ApiProblem,
  ServerFacts,
  UpdateChoiceChange,
  UpdateFacts,
} from "@/api/api.contract.ts";
import { useAction } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { Alert } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Switch } from "@/components/ui/switch.tsx";
import { useText } from "@/i18n/language.context.tsx";
import type { TextKey } from "@/i18n/text.en.ts";
import type { TextParams } from "@/i18n/text.format.ts";
import { ProblemAlert } from "@/shell/screen.frame.tsx";
import {
  buildUpdateView,
  judgeUpdateAnswer,
  type UpdateJudgment,
  type UpdateWatch,
} from "./status.update.view.ts";

type UpdateProgress =
  | { kind: "idle" }
  | { kind: "confirming" }
  | { kind: "asking" }
  | { kind: "updating"; watch: UpdateWatch }
  | { kind: "refused"; problem: ApiProblem }
  | { kind: "rolled-back" }
  | { kind: "not-started" }
  | { kind: "timed-out"; fix: string };

type UpdateRowsProps = { facts: ServerFacts; onChange: (facts: ServerFacts) => void };

const UPDATE_POLL_MS = 1000;
// why: any status but 0, which ProblemAlert reads as "the server is not answering"
const UPDATE_PROBLEM_STATUS = 503;
const LINK_CLASS =
  "inline-flex w-fit items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline";
const PROGRESS_DETAILS: Readonly<Partial<Record<UpdateProgress["kind"], TextKey>>> = {
  "rolled-back": "update.rolledBack",
  "not-started": "update.notStarted",
  "timed-out": "update.timedOut",
};

// why: a proxy before the update feature reports no update facts, so it shows no rows rather than a guess
function UpdateRows({ facts, onChange }: UpdateRowsProps) {
  const update = facts.update;

  if (update === undefined || facts.pid === undefined) {
    return null;
  }

  const view = (
    <>
      <StoppedNoticeRow facts={facts} update={update} onChange={onChange} />
      <UpdateNowRow facts={facts} update={update} pid={facts.pid} />
    </>
  );

  return view;
}

// why: the switches live in the folded options, apart from the update row that stays in view
function UpdateSwitches({ facts, onChange }: UpdateRowsProps) {
  const update = facts.update;

  if (update === undefined) {
    return null;
  }

  const switches = <UpdateSwitchRows facts={facts} update={update} onChange={onChange} />;

  return switches;
}

type StoppedNoticeRowProps = {
  facts: ServerFacts;
  update: UpdateFacts;
  onChange: (facts: ServerFacts) => void;
};

// why: the proxy that an update left stopped could not say so; this one shows it until the person dismisses it (SPEC wave D)
function StoppedNoticeRow({ facts, update, onChange }: StoppedNoticeRowProps) {
  const { text, language } = useText();
  const dismiss = useAction(settingsApi.dismissStoppedNotice);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const notice = buildUpdateView(update, language, Date.now()).stopped;

  if (notice === undefined) {
    return null;
  }

  const answer = async () => {
    const dismissed = await dismiss.start();

    if (!dismissed.isOk) {
      setProblem(dismissed.problem);
      return;
    }

    setProblem(undefined);
    onChange({ ...facts, update: dismissed.value });
  };
  const row = (
    <div className="flex flex-col gap-3 px-4 py-3">
      <Alert tone="warning" title={text("update.stoppedTitle")}>
        <p>{text(notice.key, notice.params)}</p>
        <Button
          className="mt-2"
          size="small"
          disabled={dismiss.isRunning}
          onClick={() => void answer()}
        >
          {text("update.stoppedDismiss")}
        </Button>
      </Alert>
      {problem === undefined ? null : (
        <ProblemAlert problem={problem} title={text("update.stoppedDismissFailed")} />
      )}
    </div>
  );

  return row;
}

type UpdateNowRowProps = { facts: ServerFacts; update: UpdateFacts; pid: number };

function UpdateNowRow({ facts, update, pid }: UpdateNowRowProps) {
  const { text, language } = useText();
  const progress = useUpdateProgress(facts, pid);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const { state } = progress;
  const isConfirming = state.kind === "confirming";
  // why: the proxy asks the registry before it answers, which can take up to 30 s when the registry is slow
  const isUpdating = state.kind === "updating" || state.kind === "asking";
  const view = buildUpdateView(update, language, Date.now());
  const isBusy = isUpdating || view.isWorking;

  useEffect(() => {
    if (isConfirming) {
      confirmRef.current?.focus();
    }
  }, [isConfirming]);

  const problem = describeProgressProblem(state, facts.settingsDirectory, text);
  const target = view.target ?? "";
  const row = (
    <div className="flex flex-col gap-3 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-medium">{text("update.title")}</span>
          <span id="update-summary" className="text-xs text-muted-foreground">
            {text(view.summary.key, view.summary.params)}
          </span>
          {view.provenanceKey === undefined ? null : (
            <span className="text-xs text-muted-foreground">{text(view.provenanceKey)}</span>
          )}
          {view.installCommand === undefined ? null : (
            <code className="w-fit rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs">
              {view.installCommand}
            </code>
          )}
          {view.checked === undefined ? null : (
            <span className="text-xs text-muted-foreground">
              {text("update.checked", { time: view.checked })}
            </span>
          )}
          {view.releaseNotesUrl === undefined ? null : (
            <a
              href={view.releaseNotesUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={LINK_CLASS}
            >
              {text("update.releaseNotes", { version: target })}
              <ExternalLink aria-hidden className="size-3.5" />
              <span className="sr-only"> {text("about.newTab")}</span>
            </a>
          )}
        </div>
        {!view.canUpdate && !isBusy ? null : isConfirming ? (
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="small" onClick={progress.cancel}>
              {text("update.cancel")}
            </Button>
            <Button
              ref={confirmRef}
              variant="primary"
              size="small"
              aria-describedby="update-confirm-hint"
              onClick={() => void progress.confirm()}
            >
              <ArrowUpCircle aria-hidden />
              {text("update.confirm")}
            </Button>
          </div>
        ) : (
          <Button
            size="small"
            disabled={isBusy}
            aria-describedby="update-summary"
            onClick={progress.ask}
          >
            <ArrowUpCircle
              aria-hidden
              className={isBusy ? "motion-safe:animate-pulse" : undefined}
            />
            {isBusy ? text("update.updating") : text("update.now", { version: target })}
          </Button>
        )}
      </div>
      {isConfirming ? (
        <p id="update-confirm-hint" className="text-xs text-muted-foreground">
          {text("update.confirmHint")}
        </p>
      ) : null}
      {isConfirming && view.isUnverified ? (
        <Alert tone="warning" title={text("update.confirmUnverified")} />
      ) : null}
      <span role="status" className="sr-only">
        {isBusy ? text("update.updating") : ""}
      </span>
      {problem === undefined ? null : (
        <ProblemAlert problem={problem} title={text("update.problemTitle")} />
      )}
    </div>
  );

  return row;
}

function describeProgressProblem(
  state: UpdateProgress,
  folder: string,
  text: ReturnType<typeof useText>["text"],
): ApiProblem | undefined {
  if (state.kind === "refused") {
    return state.problem;
  }

  const detailKey = PROGRESS_DETAILS[state.kind];
  const command = state.kind === "timed-out" ? state.fix : "";
  const problem: ApiProblem | undefined =
    detailKey === undefined
      ? undefined
      : {
          status: UPDATE_PROBLEM_STATUS,
          title: text("update.problemTitle"),
          detail: text(detailKey, { folder, command }),
        };

  return problem;
}

// why: the old proxy answers until it hands its port over, then nothing answers while npm installs, then the new pid does; the page reloads so the new version's page loads too
function useUpdateProgress(facts: ServerFacts, pid: number) {
  const [state, setState] = useState<UpdateProgress>({ kind: "idle" });

  useEffect(() => {
    if (state.kind !== "updating") {
      return;
    }

    let isCurrent = true;
    const timer = setTimeout(async () => {
      const answer = await settingsApi.fetchServer();

      if (!isCurrent) {
        return;
      }

      const judgment = judgeUpdateAnswer(state.watch, answer, Date.now());

      if (judgment.outcome === "updated") {
        window.location.reload();
        return;
      }

      setState(composeProgress(judgment));
    }, UPDATE_POLL_MS);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [state]);

  const ask = () => setState({ kind: "confirming" });
  const cancel = () => setState({ kind: "idle" });
  const confirm = async () => {
    setState({ kind: "asking" });
    const accepted = await settingsApi.updateNow();
    const next: UpdateProgress = accepted.isOk
      ? {
          kind: "updating",
          watch: { oldPid: pid, oldVersion: facts.version, target: accepted.value.version },
        }
      : { kind: "refused", problem: accepted.problem };

    setState(next);
  };
  const progress = { state, ask, cancel, confirm };

  return progress;
}

function composeProgress(
  judgment: Exclude<UpdateJudgment, { outcome: "updated" }>,
): UpdateProgress {
  const progress: UpdateProgress =
    judgment.outcome === "waiting"
      ? { kind: "updating", watch: judgment.watch }
      : judgment.outcome === "timed-out"
        ? { kind: "timed-out", fix: judgment.fix }
        : { kind: judgment.outcome };

  return progress;
}

type UpdateSwitchRowsProps = {
  facts: ServerFacts;
  update: UpdateFacts;
  onChange: (facts: ServerFacts) => void;
};

function UpdateSwitchRows({ facts, update, onChange }: UpdateSwitchRowsProps) {
  const { text, language } = useText();
  const { switches } = buildUpdateView(update, language, Date.now());
  const save = useAction(settingsApi.saveUpdateChoices);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const change = async (choice: UpdateChoiceChange) => {
    const saved = await save.start(choice);

    if (!saved.isOk) {
      setProblem(saved.problem);
      return;
    }

    setProblem(undefined);
    onChange({ ...facts, update: saved.value });
  };
  const view = (
    <>
      {switches.includes("automatic") ? (
        <UpdateSwitch
          id="update-automatic"
          label="update.automatic"
          hint="update.automaticHint"
          hintParams={{ hours: update.soakHours }}
          isOn={update.isAutomatic}
          isDisabled={save.isRunning}
          onChange={(isOn) => void change({ automatic: isOn })}
        />
      ) : null}
      <UpdateSwitch
        id="update-check"
        label="update.check"
        hint="update.checkHint"
        isOn={update.isCheckOn}
        isDisabled={save.isRunning}
        onChange={(isOn) => void change({ check: isOn })}
      />
      {problem === undefined ? null : (
        <div className="px-4 py-3">
          <ProblemAlert problem={problem} title={text("state.saveFailed")} />
        </div>
      )}
    </>
  );

  return view;
}

type UpdateSwitchProps = {
  id: string;
  label: TextKey;
  hint: TextKey;
  hintParams?: TextParams;
  isOn: boolean;
  isDisabled: boolean;
  onChange: (isOn: boolean) => void;
};

function UpdateSwitch(props: UpdateSwitchProps) {
  const { text } = useText();
  const { id } = props;
  const view = (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <span id={`${id}-label`} className="text-sm font-medium">
          {text(props.label)}
        </span>
        <span id={`${id}-hint`} className="text-xs text-muted-foreground">
          {text(props.hint, props.hintParams)}
        </span>
      </div>
      <Switch
        isOn={props.isOn}
        disabled={props.isDisabled}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        onChange={props.onChange}
      />
    </div>
  );

  return view;
}

export { UpdateRows, UpdateSwitches };
