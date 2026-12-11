import { X } from "lucide-react";
import { useState } from "react";
import type { ActiveCooldown, ApiProblem } from "@/api/api.contract.ts";
import { useAction } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { Badge } from "@/components/ui/badge.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { ProblemAlert } from "@/shell/screen.frame.tsx";
import { buildCooldownRows, type CooldownRow } from "./status.view.ts";

// why: the answer carries the list left after the end, so the rest disappears at once instead of at the next refresh
function CooldownSection({
  cooldowns,
  onEnded,
}: {
  cooldowns: readonly ActiveCooldown[];
  onEnded: (left: ActiveCooldown[]) => void;
}) {
  const { text, language } = useText();
  const ending = useAction(settingsApi.endCooldown);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const rows = buildCooldownRows(cooldowns, language);
  const endRest = async (row: CooldownRow) => {
    const result = await ending.start(row.provider, row.model);

    if (!result.isOk) {
      setProblem(result.problem);
      return;
    }

    setProblem(undefined);
    onEnded(result.value.cooldowns);
  };
  const view = (
    <section aria-labelledby="cooldowns-title" className="flex flex-col gap-3">
      <h2 id="cooldowns-title" className="text-base font-semibold">
        {text("status.cooldowns")}
      </h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{text("status.cooldownsEmpty")}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {rows.map((row) => (
            <li key={row.key}>
              <Badge tone="warning" className="gap-1.5 py-1 pr-1">
                <span className="font-mono">{row.provider}</span>
                <span>{row.model ?? text("status.wholeProvider")}</span>
                <span>{text("status.until", { time: row.until })}</span>
                <button
                  type="button"
                  className="rounded-sm p-0.5 hover:bg-warning-line disabled:opacity-50"
                  disabled={ending.isRunning}
                  aria-label={text("status.endCooldown", {
                    provider: row.provider,
                    model: row.model ?? text("status.wholeProvider"),
                  })}
                  onClick={() => void endRest(row)}
                >
                  <X aria-hidden />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
      {problem === undefined ? null : (
        <ProblemAlert problem={problem} title={text("status.endCooldownFailed")} />
      )}
    </section>
  );

  return view;
}

export { CooldownSection };
