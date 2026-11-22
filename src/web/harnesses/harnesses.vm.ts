import { useCallback, useState } from "react";
import type { ApiProblem, HarnessView } from "@/api/api.contract.ts";
import { useAction, useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { chooseInitialModel, listModelChoices } from "./harnesses.view.ts";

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
  const isLinked = view.state === "connected" || view.state === "other-address";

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
export { useHarnessCardVM, useHarnessesVM };
