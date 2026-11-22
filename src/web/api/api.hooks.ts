import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiProblem, ApiResult } from "./api.contract.ts";

type Loaded<Value> = {
  data: Value | undefined;
  error: ApiProblem | undefined;
  isLoading: boolean;
  reload: () => void;
  replace: (change: Value | ((current: Value | undefined) => Value)) => void;
};

type Action<Input extends unknown[], Value> = {
  start: (...input: Input) => Promise<ApiResult<Value>>;
  isRunning: boolean;
};

// why: a client-side refusal, kept apart from status 0, which means the server did not answer
const BUSY_STATUS = -1;

function useApi<Value>(load: () => Promise<ApiResult<Value>>, refreshMs?: number): Loaded<Value> {
  const [data, setData] = useState<Value | undefined>(undefined);
  const [error, setError] = useState<ApiProblem | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [generation, setGeneration] = useState(0);
  const loadRef = useRef(load);

  loadRef.current = load;

  // biome-ignore lint/correctness/useExhaustiveDependencies: generation is the reload trigger
  useEffect(() => {
    let isCurrent = true;
    const fetchOnce = () =>
      loadRef.current().then((result) => {
        if (isCurrent) {
          applyResult(result, setData, setError);
          setIsLoading(false);
        }
      });
    const timer = refreshMs === undefined ? undefined : setInterval(fetchOnce, refreshMs);

    void fetchOnce();

    return () => {
      isCurrent = false;
      clearInterval(timer);
    };
  }, [generation, refreshMs]);

  const reload = useCallback(() => {
    setIsLoading(true);
    setGeneration((current) => current + 1);
  }, []);
  // why: an updater reads the latest data, so two answers arriving close together do not undo each other
  const replace = useCallback((change: Value | ((current: Value | undefined) => Value)) => {
    setData((current) =>
      typeof change === "function"
        ? (change as (current: Value | undefined) => Value)(current)
        : change,
    );
    setError(undefined);
  }, []);
  const loaded: Loaded<Value> = { data, error, isLoading, reload, replace };

  return loaded;
}

function applyResult<Value>(
  result: ApiResult<Value>,
  setData: (value: Value) => void,
  setError: (problem: ApiProblem | undefined) => void,
): void {
  if (result.isOk) {
    setData(result.value);
    setError(undefined);
    return;
  }

  setError(result.problem);
}

// why: the control that starts an action owns its running state and refuses a second press
function useAction<Input extends unknown[], Value>(
  perform: (...input: Input) => Promise<ApiResult<Value>>,
): Action<Input, Value> {
  const [isRunning, setIsRunning] = useState(false);
  const runningRef = useRef(false);
  const start = useCallback(
    async (...input: Input) => {
      if (runningRef.current) {
        const busy: ApiResult<Value> = {
          isOk: false,
          problem: {
            status: BUSY_STATUS,
            title: "busy",
            detail: "the previous action is still running",
          },
        };

        return busy;
      }

      runningRef.current = true;
      setIsRunning(true);

      const result = await perform(...input);

      runningRef.current = false;
      setIsRunning(false);

      return result;
    },
    [perform],
  );
  const action: Action<Input, Value> = { start, isRunning };

  return action;
}

export type { Action, Loaded };
export { useAction, useApi };
