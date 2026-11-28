import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { ProblemAlert } from "@/shell/screen.frame.tsx";
import type { ProviderRowView } from "./providers.view.ts";
import type { LocalProviderViewModel } from "./providers.vm.ts";

type LocalProviderProps = { row: ProviderRowView; viewModel: LocalProviderViewModel };

// why: a local runtime has no key to type, so its panel switches it on and reads its models instead, next to what it needs to run agents
function LocalProviderPanel({ row, viewModel }: LocalProviderProps) {
  const { text } = useText();
  const activateLabel = viewModel.isReading
    ? text("providers.localReading")
    : text(row.isEnabled ? "providers.localUpdate" : "providers.localActivate");
  const view = (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{text("providers.localNote")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={row.isEnabled ? "secondary" : "primary"}
          disabled={viewModel.isBusy}
          onClick={() => void viewModel.activate()}
        >
          {row.isEnabled ? <RefreshCw aria-hidden /> : null}
          {activateLabel}
        </Button>
        {row.isEnabled ? (
          <Button
            variant="destructive"
            className="sm:ml-auto"
            disabled={viewModel.isBusy}
            onClick={() => void viewModel.deactivate()}
          >
            {text("providers.localDeactivate")}
          </Button>
        ) : null}
      </div>
    </div>
  );

  return view;
}

// why: the problem spans the row, since a long detail would stretch the button cluster it used to sit in (review 2026-11-27)
function LocalProviderProblem({ viewModel }: { viewModel: LocalProviderViewModel }) {
  const { text } = useText();
  const feedback = viewModel.feedback;

  if (feedback === undefined) {
    return null;
  }

  const title =
    feedback.action === "deactivate"
      ? text("providers.localDeactivateFailed")
      : text("providers.localFailed");
  const view = (
    <div className="px-4 pb-3">
      <ProblemAlert problem={feedback.problem} title={title} />
    </div>
  );

  return view;
}

export { LocalProviderPanel, LocalProviderProblem };
