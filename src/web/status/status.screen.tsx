import { useState } from "react";
import type {
  ApiProblem,
  ApiResult,
  ServerFacts,
  ShortcutChange,
  StatusPage,
} from "@/api/api.contract.ts";
import { useAction, useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { Alert } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Disclosure } from "@/components/ui/disclosure.tsx";
import { Switch } from "@/components/ui/switch.tsx";
import { useText } from "@/i18n/language.context.tsx";
import type { TextKey } from "@/i18n/text.en.ts";
import { LoadError, LoadingRows, ProblemAlert, ScreenFrame } from "@/shell/screen.frame.tsx";
import { CooldownSection } from "./status.cooldowns.tsx";
import { RestartControl, RestartForegroundNote } from "./status.restart.tsx";
import { UpdateRows, UpdateSwitches } from "./status.update.tsx";
import {
  type AutostartView,
  buildRequestRows,
  buildServiceView,
  describeShortcutPlace,
  type RequestRow,
} from "./status.view.ts";

const REFRESH_MS = 2000;
// why: the tray and the CLI can change the autostart entry too; reading it every few seconds would run the registry query as often
const SERVICE_REFRESH_MS = 10_000;
const ROW_GRID = "md:grid md:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1.4fr)_6rem_4.5rem] md:gap-4";

function StatusScreen() {
  const { text, language } = useText();
  const status = useApi(settingsApi.fetchStatus, REFRESH_MS);
  const requests = buildRequestRows(status.data?.requests ?? [], language);
  const showCooldownsLeft = (cooldowns: StatusPage["cooldowns"]) =>
    status.replace((current) => ({ requests: current?.requests ?? [], cooldowns }));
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
              <ul
                aria-labelledby="requests-title"
                className="flex max-h-[32rem] flex-col divide-y divide-border overflow-y-auto"
              >
                {requests.map((row) => (
                  <RequestItem key={row.id} row={row} />
                ))}
              </ul>
            </Card>
          )}
        </section>
        <CooldownSection cooldowns={status.data?.cooldowns ?? []} onEnded={showCooldownsLeft} />
      </>
    );
  const view = (
    <ScreenFrame title={text("status.title")} description={text("status.description")}>
      {body}
      <ServiceSection />
    </ScreenFrame>
  );

  return view;
}

// why: the switch answers with the saved state, so the page shows what the system entry holds, not what was clicked
function ServiceSection() {
  const { text, language } = useText();
  const server = useApi(settingsApi.fetchServer, SERVICE_REFRESH_MS);
  const autostartChange = useAction(settingsApi.setAutostart);
  const shortcutChange = useAction(settingsApi.setShortcut);
  const [failure, setFailure] = useState<
    { entry: "autostart" | "shortcut"; problem: ApiProblem } | undefined
  >(undefined);
  const [desktopFailure, setDesktopFailure] = useState<string | undefined>(undefined);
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

  const switchEntry = async (
    entry: "autostart" | "shortcut",
    change: Promise<ApiResult<ShortcutChange>>,
  ) => {
    const result = await change;

    if (!result.isOk) {
      setFailure({ entry, problem: result.problem });
      return;
    }

    const { desktopFailure: failedDesktop, ...state } = result.value;
    const saved: ServerFacts = { ...facts, [entry]: state };

    if (entry === "shortcut") {
      setDesktopFailure(failedDesktop);
    }

    server.replace(saved);
    // why: a save clears only its own row's error, so the other switch's failure stays on screen
    setFailure((current) => (current?.entry === entry ? undefined : current));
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
          <RestartControl facts={facts} />
        </div>
        <UpdateRows facts={facts} onChange={server.replace} />
        <Disclosure
          frame="inset"
          summary={
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-medium">{text("status.options")}</span>
              <span className="text-xs text-muted-foreground">{text("status.optionsHint")}</span>
            </span>
          }
          bodyClassName="flex flex-col divide-y divide-border"
        >
          <SystemSwitchRow
            id="autostart"
            label="status.autostart"
            hint="status.autostartHint"
            unknownHint="status.autostartUnknown"
            view={service.autostart}
            isBusy={autostartChange.isRunning}
            onChange={(isOn) => void switchEntry("autostart", autostartChange.start(isOn))}
          />
          <SystemSwitchRow
            id="shortcut"
            label="status.shortcut"
            hint={describeShortcutPlace(navigator.userAgent)}
            unknownHint="status.shortcutUnknown"
            view={service.shortcut}
            isBusy={shortcutChange.isRunning}
            onChange={(isOn) => void switchEntry("shortcut", shortcutChange.start(isOn))}
          />
          <UpdateSwitches facts={facts} onChange={server.replace} />
          <RestartForegroundNote facts={facts} />
          <p className="px-4 py-3 text-xs text-muted-foreground">
            {text("status.stopHint")}{" "}
            <code className="font-mono text-foreground">flex-patchbay stop</code>
          </p>
        </Disclosure>
      </Card>
      {failure === undefined ? null : (
        <ProblemAlert problem={failure.problem} title={text("state.saveFailed")} />
      )}
      {desktopFailure === undefined ? null : (
        <Alert tone="warning" title={text("shortcut.desktopFailed")}>
          <p>{desktopFailure}</p>
        </Alert>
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

type SystemSwitchRowProps = {
  id: string;
  label: TextKey;
  hint: TextKey;
  unknownHint: TextKey;
  view: AutostartView;
  isBusy: boolean;
  onChange: (isOn: boolean) => void;
};

// why: Start with the system and the app shortcut are per-user entries with the same switch, install note and unknown state
function SystemSwitchRow(props: SystemSwitchRowProps) {
  const { text } = useText();
  const { id, view: entry } = props;
  const hint =
    entry.kind === "switch"
      ? text(props.hint)
      : entry.kind === "unavailable"
        ? text("status.autostartUnavailable")
        : text(props.unknownHint);
  const view = (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <span id={`${id}-label`} className="text-sm font-medium">
          {text(props.label)}
        </span>
        <span id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </span>
        {entry.kind === "unavailable" ? (
          <code className="w-fit rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs">
            {entry.installCommand}
          </code>
        ) : null}
      </div>
      {entry.kind === "switch" ? (
        <Switch
          isOn={entry.isOn}
          disabled={props.isBusy}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`}
          onChange={props.onChange}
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
