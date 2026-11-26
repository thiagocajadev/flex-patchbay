import { Alert } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { LoadError, LoadingRows, ProblemAlert, ScreenFrame } from "@/shell/screen.frame.tsx";
import { AdvancedRoutes } from "./routes.advanced.tsx";
import { CatchAllCard } from "./routes.priority.tsx";
import { type RoutesViewModel, useRoutesVM } from "./routes.vm.ts";

function RoutesScreen() {
  const { text } = useText();
  const viewModel = useRoutesVM();
  const description = text("routes.description");
  const body = viewModel.isLoading ? (
    <LoadingRows count={3} />
  ) : viewModel.error !== undefined ? (
    <LoadError problem={viewModel.error} onRetry={viewModel.reload} />
  ) : (
    <RouteList viewModel={viewModel} />
  );
  const view = (
    <ScreenFrame title={text("routes.title")} description={description}>
      {body}
    </ScreenFrame>
  );

  return view;
}

function RouteList({ viewModel }: { viewModel: RoutesViewModel }) {
  const view = (
    <div className="flex flex-col gap-6">
      <CatchAllCard viewModel={viewModel} />
      <AdvancedRoutes viewModel={viewModel} />
      <SaveBar viewModel={viewModel} />
    </div>
  );

  return view;
}

function SaveBar({ viewModel }: { viewModel: RoutesViewModel }) {
  const { text } = useText();
  const feedback =
    viewModel.feedback?.kind === "problem" ? (
      <ProblemAlert problem={viewModel.feedback.problem} title={text("state.saveFailed")} />
    ) : viewModel.feedback?.kind === "saved" ? (
      <Alert tone="success" title={text("routes.saved")} />
    ) : null;
  const issues =
    viewModel.issues.length === 0 ? null : (
      <Alert tone="warning" title={text("routes.fixFirst")}>
        <ul className="flex flex-col gap-0.5">
          {viewModel.issues.map((issue) => {
            const name =
              issue.params.name === ""
                ? text("routes.unnamedRoute", { route: issue.params.route ?? "" })
                : issue.params.name;
            const message = text(issue.text, { ...issue.params, name: name ?? "" });
            const item = <li key={issue.key}>{message}</li>;

            return item;
          })}
        </ul>
      </Alert>
    );
  const bar = viewModel.isDirty ? (
    <div className="sticky bottom-4 flex flex-col gap-3 rounded-lg border border-border bg-card/95 px-4 py-3 shadow-md backdrop-blur">
      {issues}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-muted-foreground">{text("routes.unsaved")}</span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={viewModel.discard}>
            {text("routes.discard")}
          </Button>
          <Button
            variant="primary"
            onClick={() => void viewModel.save()}
            disabled={viewModel.isSaving}
          >
            {text(viewModel.isSaving ? "routes.saving" : "routes.save")}
          </Button>
        </div>
      </div>
    </div>
  ) : null;
  const view = (
    <>
      {feedback}
      {bar}
    </>
  );

  return view;
}

export { RoutesScreen };
