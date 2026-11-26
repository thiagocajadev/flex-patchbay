import { useState } from "react";
import type { ApiProblem, ServerFacts } from "@/api/api.contract.ts";
import { useAction, useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Switch } from "@/components/ui/switch.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { LoadError, LoadingRows, ProblemAlert, ScreenFrame } from "@/shell/screen.frame.tsx";
import {
  buildCooldownRows,
  buildRequestRows,
  buildServiceView,
  type RequestRow,
  type ServiceView,
} from "./status.view.ts";

const REFRESH_MS = 2000;
// why: the tray and the CLI can change the autostart entry too; reading it every few seconds would run the registry query as often
const SERVICE_REFRESH_MS = 10_000;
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
      <ServiceSection />
      {body}
    </ScreenFrame>
  );

  return view;
}

// why: the switch answers with the saved state, so the page shows what the system entry holds, not what was clicked
function ServiceSection() {
  const { text, language } = useText();
  const server = useApi(settingsApi.fetchServer, SERVICE_REFRESH_MS);
  const autostartChange = useAction(settingsApi.setAutostart);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const facts = server.data;

  if (facts === undefined) {
    const pending =
      server.error === undefined ? (
        <LoadingRows count={2} />
      ) : (
        <LoadError problem={server.error} onRetry={server.reload} />
      );

    return pending;
  }

  const switchAutostart = async (isOn: boolean) => {
    const result = await autostartChange.start(isOn);

    if (!result.isOk) {
      setProblem(result.problem);
      return;
    }

    const saved: ServerFacts = { ...facts, autostart: result.value };

    server.replace(saved);
    setProblem(undefined);
  };
  const service = buildServiceView(facts, language);
  const view = (
    <section aria-labelledby="service-title" className="flex flex-col gap-3">
      <h2 id="service-title" className="text-base font-semibold">
        {text("status.service")}
      </h2>
      <Card className="flex flex-col divide-y divide-border">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-sm">
          <Badge tone="success">{text(service.mode)}</Badge>
          <dl className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <ServiceFact label={text("status.serviceVersion")} value={service.version} />
            <ServiceFact label={text("status.serviceProcess")} value={service.pid} />
            <ServiceFact label={text("status.serviceSince")} value={service.since} />
          </dl>
        </div>
        <AutostartRow
          service={service}
          isBusy={autostartChange.isRunning}
          onChange={(isOn) => void switchAutostart(isOn)}
        />
        <p className="px-4 py-3 text-xs text-muted-foreground">
          {text("status.stopHint")}{" "}
          <code className="font-mono text-foreground">flex-patchbay stop</code>
        </p>
      </Card>
      {problem === undefined ? null : (
        <ProblemAlert problem={problem} title={text("state.saveFailed")} />
      )}
    </section>
  );

  return view;
}

function ServiceFact({ label, value }: { label: string; value: string | undefined }) {
  if (value === undefined) {
    return null;
  }

  const view = (
    <div className="flex items-baseline gap-1.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-mono text-xs">{value}</dd>
    </div>
  );

  return view;
}

function AutostartRow({
  service,
  isBusy,
  onChange,
}: {
  service: ServiceView;
  isBusy: boolean;
  onChange: (isOn: boolean) => void;
}) {
  const { text } = useText();
  const { autostart } = service;
  const hint =
    autostart.kind === "switch"
      ? text("status.autostartHint")
      : autostart.kind === "unavailable"
        ? text("status.autostartUnavailable")
        : text("status.autostartUnknown");
  const view = (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <span id="autostart-label" className="text-sm font-medium">
          {text("status.autostart")}
        </span>
        <span id="autostart-hint" className="text-xs text-muted-foreground">
          {hint}
        </span>
        {autostart.kind === "unavailable" ? (
          <code className="w-fit rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs">
            {autostart.installCommand}
          </code>
        ) : null}
      </div>
      {autostart.kind === "switch" ? (
        <Switch
          isOn={autostart.isOn}
          disabled={isBusy}
          aria-labelledby="autostart-label"
          aria-describedby="autostart-hint"
          onChange={onChange}
        />
      ) : null}
    </div>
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
