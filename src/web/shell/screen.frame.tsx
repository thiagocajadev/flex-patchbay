import type { ReactNode } from "react";
import type { ApiProblem } from "@/api/api.contract.ts";
import { Alert } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { useText } from "@/i18n/language.context.tsx";

type ScreenFrameProps = { title: string; description: ReactNode; children?: ReactNode };

function ScreenFrame({ title, description, children }: ScreenFrameProps) {
  const view = (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-1.5">
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="max-w-prose text-muted-foreground">{description}</p>
      </header>
      {children}
    </div>
  );

  return view;
}

function LoadingRows({ count = 4 }: { count?: number }) {
  const { text } = useText();
  const rows = Array.from({ length: count }, (_, position) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: identical placeholders that never reorder
    <Skeleton key={position} className="h-14 w-full" />
  ));
  const view = (
    <div className="flex flex-col gap-2" role="status" aria-label={text("state.loading")}>
      {rows}
    </div>
  );

  return view;
}

function ProblemAlert({ problem, title }: { problem: ApiProblem; title: string }) {
  const { text } = useText();
  const isOffline = problem.status === 0;
  const issues = problem.errors ?? [];
  const view = (
    <Alert tone="destructive" title={isOffline ? text("state.offlineTitle") : title}>
      <p>{isOffline ? text("state.offlineDetail") : problem.detail}</p>
      {issues.length > 0 && !isOffline ? (
        <ul className="mt-1 flex flex-col gap-0.5 font-mono text-xs">
          {issues.map((issue) => (
            <li key={`${issue.field ?? ""}${issue.line ?? ""}`}>{issue.field ?? issue.reason}</li>
          ))}
        </ul>
      ) : null}
    </Alert>
  );

  return view;
}

function LoadError({ problem, onRetry }: { problem: ApiProblem; onRetry: () => void }) {
  const { text } = useText();
  const view = (
    <div className="flex flex-col items-start gap-3">
      <ProblemAlert problem={problem} title={text("state.loadFailed")} />
      <Button onClick={onRetry}>{text("state.retry")}</Button>
    </div>
  );

  return view;
}

export { LoadError, LoadingRows, ProblemAlert, ScreenFrame };
