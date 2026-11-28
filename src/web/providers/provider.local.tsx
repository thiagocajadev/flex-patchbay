import { Check, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { ProblemAlert } from "@/shell/screen.frame.tsx";
import type { ProviderRowView } from "./providers.view.ts";
import type { LocalProviderViewModel } from "./providers.vm.ts";

type LocalProviderProps = { row: ProviderRowView; viewModel: LocalProviderViewModel };

// why: a local runtime has no key to type, so its row switches it on and reads its models instead
function LocalProviderControls({ row, viewModel }: LocalProviderProps) {
  const { text } = useText();
  const activateLabel = viewModel.isReading
    ? text("providers.localReading")
    : text(row.isEnabled ? "providers.localUpdate" : "providers.localActivate");
  const view = (
    <>
      {row.isEnabled ? (
        <Badge tone="success">
          <Check aria-hidden />
          {text("providers.localActive")}
        </Badge>
      ) : null}
      <Button
        size="small"
        variant={row.isEnabled ? "ghost" : "secondary"}
        disabled={viewModel.isBusy}
        onClick={() => void viewModel.activate()}
      >
        {row.isEnabled ? <RefreshCw aria-hidden /> : null}
        {activateLabel}
      </Button>
      {row.isEnabled ? (
        <Button
          size="small"
          variant="ghost"
          disabled={viewModel.isBusy}
          onClick={() => void viewModel.deactivate()}
        >
          {text("providers.localDeactivate")}
        </Button>
      ) : null}
    </>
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

function LocalProviderNote() {
  const { text } = useText();
  const note = (
    <p className="px-4 pb-3 text-xs text-muted-foreground">{text("providers.localNote")}</p>
  );

  return note;
}

export { LocalProviderControls, LocalProviderNote, LocalProviderProblem };
