import { useState } from "react";
import type { ApiProblem, ServerFacts } from "@/api/api.contract.ts";
import { useAction } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { Button } from "@/components/ui/button.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { ProblemAlert } from "@/shell/screen.frame.tsx";
import { shouldOfferAutomaticUpdates } from "./update.offer.view.ts";

type UpdateOfferProps = {
  facts: ServerFacts | undefined;
  onChange: (facts: ServerFacts) => void;
};

// why: automatic updates are opt-in, so nothing installs on its own without this click; the Status switch stays for later (SPEC)
function UpdateOffer({ facts, onChange }: UpdateOfferProps) {
  const { text } = useText();
  const turnOn = useAction(settingsApi.saveUpdateChoices);
  const later = useAction(settingsApi.answerUpdateOffer);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);

  if (facts === undefined || !shouldOfferAutomaticUpdates(facts)) {
    return null;
  }

  const answer = async (isAutomatic: boolean) => {
    const result = isAutomatic ? await turnOn.start({ automatic: true }) : await later.start();

    if (!result.isOk) {
      setProblem(result.problem);
      return;
    }

    onChange({ ...facts, update: result.value });
  };
  const isBusy = turnOn.isRunning || later.isRunning;
  const view = (
    <section
      aria-labelledby="update-offer-title"
      className="mb-6 flex flex-col gap-3 rounded-md border border-info-line p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="update-offer-title" className="text-sm font-semibold">
          {text("update.offerTitle")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {text("update.offerDetail", { hours: facts.update?.soakHours ?? "" })}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={isBusy} onClick={() => void answer(true)}>
          {text("update.offerTurnOn")}
        </Button>
        <Button variant="ghost" disabled={isBusy} onClick={() => void answer(false)}>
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

export { UpdateOffer };
