import { RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ApiProblem, ServerFacts } from "@/api/api.contract.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { Button } from "@/components/ui/button.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { ProblemAlert } from "@/shell/screen.frame.tsx";
import { judgeRestartAnswer, type RestartWatch } from "./status.view.ts";

type RestartState =
  | { kind: "idle" }
  | { kind: "confirming" }
  | { kind: "restarting"; watch: RestartWatch }
  | { kind: "refused"; problem: ApiProblem }
  | { kind: "rolled-back" }
  | { kind: "timed-out" };

const RESTART_POLL_MS = 500;
// why: any status but 0, which ProblemAlert reads as "the server is not answering"
const RESTART_PROBLEM_STATUS = 503;

// why: a terminal run belongs to its terminal, so only a background proxy offers the button (SPEC); it sits in the card's header row, and its hint and problem wrap onto their own line
function RestartControl({ facts }: { facts: ServerFacts }) {
  const { text } = useText();
  const restart = useProxyRestart();
  const confirmRef = useRef<HTMLButtonElement>(null);
  const { state } = restart;
  const isConfirming = state.kind === "confirming";
  const isRestarting = state.kind === "restarting";

  useEffect(() => {
    if (isConfirming) {
      confirmRef.current?.focus();
    }
  }, [isConfirming]);

  if (facts.mode !== "service") {
    return null;
  }

  const problem = describeRestartProblem(state, facts.settingsDirectory, text);
  const view = (
    <>
      {isConfirming ? (
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" size="small" onClick={restart.cancel}>
            {text("status.restartCancel")}
          </Button>
          <Button
            ref={confirmRef}
            variant="primary"
            size="small"
            aria-describedby="restart-hint"
            onClick={() => void restart.confirm()}
          >
            <RotateCw aria-hidden />
            {text("status.restartConfirm")}
          </Button>
        </div>
      ) : (
        <Button
          className="ml-auto"
          size="small"
          disabled={isRestarting}
          title={text("status.restartHint")}
          aria-describedby="restart-hint"
          onClick={restart.ask}
        >
          <RotateCw aria-hidden className={isRestarting ? "motion-safe:animate-spin" : undefined} />
          {text(isRestarting ? "status.restarting" : "status.restart")}
        </Button>
      )}
      <span
        id="restart-hint"
        className={isConfirming ? "basis-full text-right text-xs text-muted-foreground" : "sr-only"}
      >
        {text("status.restartHint")}
      </span>
      <span role="status" className="sr-only">
        {isRestarting ? text("status.restarting") : ""}
      </span>
      {problem === undefined ? null : (
        <div className="basis-full">
          <ProblemAlert problem={problem} title={text("status.restartFailed")} />
        </div>
      )}
    </>
  );

  return view;
}

function RestartForegroundNote({ facts }: { facts: ServerFacts }) {
  const { text } = useText();

  if (facts.mode === "service") {
    return null;
  }

  const note = (
    <p className="px-4 py-3 text-xs text-muted-foreground">{text("status.restartForeground")}</p>
  );

  return note;
}

function describeRestartProblem(
  state: RestartState,
  folder: string,
  text: ReturnType<typeof useText>["text"],
): ApiProblem | undefined {
  if (state.kind === "refused") {
    return state.problem;
  }

  const detail =
    state.kind === "rolled-back"
      ? text("status.restartRolledBack", { folder })
      : state.kind === "timed-out"
        ? text("status.restartTimedOut", { folder })
        : undefined;
  const problem: ApiProblem | undefined =
    detail === undefined
      ? undefined
      : { status: RESTART_PROBLEM_STATUS, title: text("status.restartFailed"), detail };

  return problem;
}

// why: the old process answers until its port closes, then nothing answers, then the new pid does; the page reloads so a rebuilt page loads too
function useProxyRestart() {
  const [state, setState] = useState<RestartState>({ kind: "idle" });

  useEffect(() => {
    if (state.kind !== "restarting") {
      return;
    }

    let isCurrent = true;
    const timer = setTimeout(async () => {
      const answer = await settingsApi.fetchServer();

      if (!isCurrent) {
        return;
      }

      const judgment = judgeRestartAnswer(state.watch, answer, Date.now());

      if (judgment.outcome === "back") {
        window.location.reload();
        return;
      }

      setState(
        judgment.outcome === "waiting"
          ? { kind: "restarting", watch: judgment.watch }
          : { kind: judgment.outcome },
      );
    }, RESTART_POLL_MS);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [state]);

  const ask = () => setState({ kind: "confirming" });
  const cancel = () => setState({ kind: "idle" });
  const confirm = async () => {
    const accepted = await settingsApi.restartProxy();
    const next: RestartState = accepted.isOk
      ? {
          kind: "restarting",
          watch: { oldPid: accepted.value.pid, startedMs: Date.now(), hasSeenDown: false },
        }
      : { kind: "refused", problem: accepted.problem };

    setState(next);
  };
  const restart = { state, ask, cancel, confirm };

  return restart;
}

export { RestartControl, RestartForegroundNote };
