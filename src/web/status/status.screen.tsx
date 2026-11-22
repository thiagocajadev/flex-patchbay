import { useState } from "react";
import { useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { LoadError, LoadingRows, ProblemAlert, ScreenFrame } from "@/shell/screen.frame.tsx";
import { buildCooldownRows, buildRequestRows, type RequestRow } from "./status.view.ts";

const REFRESH_MS = 2000;
const PAGE_SIZE = 25;
const ROW_GRID = "md:grid md:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1.4fr)_6rem_4.5rem] md:gap-4";

function StatusScreen() {
  const { text, language } = useText();
  const status = useApi(settingsApi.fetchStatus, REFRESH_MS);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const requests = buildRequestRows(status.data?.requests ?? [], language);
  const cooldowns = buildCooldownRows(status.data?.cooldowns ?? [], language);
  const body =
    status.data === undefined && status.isLoading ? (
      <LoadingRows count={4} />
    ) : status.data === undefined && status.error !== undefined ? (
      <LoadError problem={status.error} onRetry={status.reload} />
    ) : (
      <>
        {status.error === undefined ? null : (
          <ProblemAlert problem={status.error} title={text("state.loadFailed")} />
        )}
        <section aria-labelledby="cooldowns-title" className="flex flex-col gap-3">
          <h2 id="cooldowns-title" className="text-base font-semibold">
            {text("status.cooldowns")}
          </h2>
          {cooldowns.length === 0 ? (
            <p className="text-muted-foreground">{text("status.cooldownsEmpty")}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {cooldowns.map((cooldown) => (
                <li key={cooldown.key}>
                  <Badge tone="warning" className="gap-1.5 py-1">
                    <span className="font-mono">{cooldown.provider}</span>
                    <span>{cooldown.model ?? text("status.wholeProvider")}</span>
                    <span>{text("status.until", { time: cooldown.until })}</span>
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="requests-title" className="flex flex-col gap-3">
          <h2 id="requests-title" className="text-base font-semibold">
            {text("status.requests")}
          </h2>
          {requests.length === 0 ? (
            <Card className="border-dashed p-6 shadow-none">
              <p className="text-muted-foreground">{text("status.empty")}</p>
            </Card>
          ) : (
            <Card>
              <div
                className={`hidden border-b border-border px-4 py-2 text-xs font-medium text-muted-foreground ${ROW_GRID}`}
                aria-hidden
              >
                <span>{text("status.time")}</span>
                <span>{text("status.model")}</span>
                <span>{text("status.answeredBy")}</span>
                <span>{text("status.result")}</span>
                <span className="text-right">{text("status.duration")}</span>
              </div>
              <ul className="flex flex-col divide-y divide-border">
                {requests.slice(0, visibleCount).map((row) => (
                  <RequestItem key={row.id} row={row} />
                ))}
              </ul>
            </Card>
          )}
          {requests.length > visibleCount ? (
            <div>
              <Button onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
                {text("status.showMore", {
                  count: Math.min(PAGE_SIZE, requests.length - visibleCount),
                })}
              </Button>
            </div>
          ) : null}
        </section>
      </>
    );
  const view = (
    <ScreenFrame title={text("status.title")} description={text("status.description")}>
      {body}
    </ScreenFrame>
  );

  return view;
}

function RequestItem({ row }: { row: RequestRow }) {
  const { text } = useText();
  const result =
    "code" in row.resultLabel ? String(row.resultLabel.code) : text(row.resultLabel.text);
  const view = (
    <li className={`flex flex-col gap-1.5 px-4 py-3 text-sm ${ROW_GRID}`}>
      <span className="font-mono text-xs text-muted-foreground md:pt-0.5">
        <span className="sr-only">{text("status.time")}: </span>
        {row.time}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="sr-only">{text("status.model")}: </span>
        <code className="truncate font-mono">{row.model}</code>
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="sr-only">{text("status.answeredBy")}: </span>
        <code className="truncate font-mono">{row.answeredBy ?? "—"}</code>
        {row.failures.map((failure) => (
          <span key={failure.key} className="text-xs text-muted-foreground">
            <span className="font-mono">{failure.target}</span>: {text(failure.reason)}
            {failure.count > 1 ? ` ×${failure.count}` : ""}
          </span>
        ))}
        {row.detail === undefined ? null : (
          <span className="text-xs text-destructive-ink">{row.detail}</span>
        )}
      </span>
      <span>
        <span className="sr-only">{text("status.result")}: </span>
        <Badge tone={row.resultTone}>{result}</Badge>
      </span>
      <span className="font-mono text-xs text-muted-foreground md:pt-0.5 md:text-right">
        <span className="sr-only">{text("status.duration")}: </span>
        {row.duration ?? ""}
      </span>
    </li>
  );

  return view;
}

export { StatusScreen };
