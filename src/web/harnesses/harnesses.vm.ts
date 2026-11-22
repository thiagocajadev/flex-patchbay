import { useCallback, useState } from "react";
import type { ApiProblem, HarnessView } from "@/api/api.contract.ts";
import { useAction, useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { chooseInitialModel, listModelChoices, maskToken } from "./harnesses.view.ts";

type HarnessFeedback =
  | { kind: "connected" }
  | { kind: "disconnected" }
  | { kind: "problem"; problem: ApiProblem };

function useHarnessesVM() {
  const harnesses = useApi(settingsApi.fetchHarnesses);
  const settings = useApi(settingsApi.fetchSettings);
  const choices = listModelChoices(settings.data?.routes ?? []);
  const { replace } = harnesses;
  const replaceView = useCallback(
    (view: HarnessView) =>
      replace((current) => (current ?? []).map((known) => (known.id === view.id ? view : known))),
    [replace],
  );
  const viewModel = {
    views: harnesses.data ?? [],
    choices,
    isLoading:
      (harnesses.isLoading && harnesses.data === undefined) ||
      (settings.isLoading && settings.data === undefined),
    error:
      harnesses.data === undefined
        ? harnesses.error
        : settings.data === undefined
          ? settings.error
          : undefined,
    reload: () => {
      harnesses.reload();
      settings.reload();
    },
    replaceView,
  };

  return viewModel;
}

type CopyState = "idle" | "copied" | "failed";

const COPY_RESET_MS = 2000;

// why: the clipboard can be missing or refused (an insecure origin, a document without focus), so a failure is shown instead of thrown
function useAccessTokenVM() {
  const session = useApi(settingsApi.fetchSession);
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const token = session.data?.token;
  const copy = async () => {
    if (token === undefined) {
      return;
    }

    const isCopied = await navigator.clipboard
      ?.writeText(token)
      .then(() => true)
      .catch(() => false);

    setCopyState(isCopied === true ? "copied" : "failed");
    setTimeout(() => setCopyState("idle"), COPY_RESET_MS);
  };
  const viewModel = {
    hint: token === undefined ? undefined : maskToken(token),
    copyState,
    error: session.data === undefined ? session.error : undefined,
    reload: session.reload,
    copy,
  };

  return viewModel;
}

function useHarnessCardVM(
  view: HarnessView,
  choices: readonly string[],
  replaceView: (view: HarnessView) => void,
) {
  const [model, setModel] = useState(() => chooseInitialModel(view, choices));
  const [feedback, setFeedback] = useState<HarnessFeedback | undefined>(undefined);
  const [isConfirming, setIsConfirming] = useState(false);
  const connecting = useAction(settingsApi.connectHarness);
  const disconnecting = useAction(settingsApi.disconnectHarness);
  const modelForRequest = model === "" ? undefined : model;
  const canConnect = !view.needsModel || choices.length > 0;
  const isLinked = view.state !== "not-connected" && view.state !== "unreadable";

  const connect = async () => {
    const result = await connecting.start(view.id, modelForRequest);

    setIsConfirming(false);

    if (!result.isOk) {
      setFeedback({ kind: "problem", problem: result.problem });
      return;
    }

    replaceView(result.value);
    setFeedback({ kind: "connected" });
  };

  const disconnect = async () => {
    if (!isConfirming) {
      setIsConfirming(true);
      return;
    }

    setIsConfirming(false);

    const result = await disconnecting.start(view.id);

    if (!result.isOk) {
      setFeedback({ kind: "problem", problem: result.problem });
      return;
    }

    replaceView(result.value);
    setFeedback({ kind: "disconnected" });
  };

  const viewModel = {
    model,
    modelForRequest,
    feedback,
    isConfirming,
    canConnect,
    isLinked,
    isConnecting: connecting.isRunning,
    isDisconnecting: disconnecting.isRunning,
    isBusy: connecting.isRunning || disconnecting.isRunning,
    chooseModel: (next: string) => {
      setModel(next);
      setFeedback(undefined);
    },
    connect,
    disconnect,
  };

  return viewModel;
}

export type { HarnessFeedback };
export { useAccessTokenVM, useHarnessCardVM, useHarnessesVM };
