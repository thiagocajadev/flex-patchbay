import { useState } from "react";
import type { ApiProblem, ServerFacts } from "@/api/api.contract.ts";
import { useAction } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { Alert } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { ProblemAlert } from "@/shell/screen.frame.tsx";
import { describeOfferPlace, shouldOfferShortcuts } from "./shortcut.offer.view.ts";

type ShortcutOfferProps = {
  facts: ServerFacts | undefined;
  onChange: (facts: ServerFacts) => void;
};

// why: a first-run offer instead of an npm postinstall, so nothing is created without a click; the Status switch stays for later (SPEC 2)
function ShortcutOffer({ facts, onChange }: ShortcutOfferProps) {
  const { text } = useText();
  const create = useAction(settingsApi.setShortcut);
  const later = useAction(settingsApi.answerShortcutOffer);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [desktopFailure, setDesktopFailure] = useState<string | undefined>(undefined);

  if (desktopFailure !== undefined) {
    const note = (
      <Alert tone="warning" title={text("shortcut.desktopFailed")} className="mb-6">
        <p>{desktopFailure}</p>
        <Button size="small" className="mt-2" onClick={() => setDesktopFailure(undefined)}>
          {text("offer.close")}
        </Button>
      </Alert>
    );

    return note;
  }

  if (facts === undefined || !shouldOfferShortcuts(facts)) {
    return null;
  }

  const createShortcuts = async () => {
    const result = await create.start(true);

    if (!result.isOk) {
      setProblem(result.problem);
      return;
    }

    const { desktopFailure: failure, ...state } = result.value;

    setDesktopFailure(failure);
    onChange({ ...facts, shortcut: state, shortcutOffer: "answered" });
  };
  const answerLater = async () => {
    const result = await later.start();

    if (!result.isOk) {
      setProblem(result.problem);
      return;
    }

    onChange({ ...facts, shortcutOffer: "answered" });
  };
  const isBusy = create.isRunning || later.isRunning;
  const view = (
    <section
      aria-labelledby="shortcut-offer-title"
      className="mb-6 flex flex-col gap-3 rounded-md border border-info-line p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="shortcut-offer-title" className="text-sm font-semibold">
          {text("offer.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {text(describeOfferPlace(navigator.userAgent))}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={isBusy} onClick={() => void createShortcuts()}>
          {text("offer.create")}
        </Button>
        <Button variant="ghost" disabled={isBusy} onClick={() => void answerLater()}>
          {text("offer.later")}
        </Button>
      </div>
      {problem === undefined ? null : (
        <ProblemAlert problem={problem} title={text("state.saveFailed")} />
      )}
    </section>
  );

  return view;
}

export { ShortcutOffer };
