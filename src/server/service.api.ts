import { type Context, Hono } from "hono";
import { composeFailure, composeSuccess } from "./api.envelope.ts";
import type { Autostart, AutostartState } from "./autostart.contract.ts";
import type { Launcher } from "./launcher.contract.ts";
import type { ServiceMode } from "./service.pid.ts";
import { readBody } from "./settings.api.ts";
import type { ShortcutOfferStore } from "./shortcut.offer.ts";

type ServerFacts = { version: string; address: string; settingsDirectory: string };

type ServiceControl = {
  pid: number;
  mode: ServiceMode;
  startedAt: string;
  autostart: Autostart;
  onAutostartChange: (state: AutostartState) => void;
  // why: present only in service mode with a way to start the successor; a foreground proxy belongs to its terminal
  restart?: () => void;
  shortcut?: Launcher;
  onShortcutChange?: (state: AutostartState) => void;
  shortcutOffer?: ShortcutOfferStore;
};

type SystemSwitch = { target: Autostart; onChange: (state: AutostartState) => void };

type SwitchWording = { action: string; name: string; changeTitle: string };

type ServiceApiDependencies = { server: ServerFacts; service?: ServiceControl };

const ACTION_RESTART = "service.restart";
const ACTION_OFFER = "shortcut.offer";
const STATUS_ACCEPTED = 202;
const AUTOSTART_WORDING: SwitchWording = {
  action: "autostart.save",
  name: "Start with the system",
  changeTitle: "Start with the system was not changed",
};
const SHORTCUT_WORDING: SwitchWording = {
  action: "shortcut.save",
  name: "The app shortcut",
  changeTitle: "The app shortcut was not changed",
};
const STATUS_BAD_REQUEST = 400;
const STATUS_CONFLICT = 409;
const STATUS_INTERNAL = 500;
const STATUS_UNAVAILABLE = 503;
// why: the restart closes every connection, so it waits until the 202 has left; the page then watches /api/server for the new pid
const RESTART_AFTER_ANSWER_MS = 200;

// why: the guard holds every route here to the token and this machine's page; stopping the proxy stays in the CLI, and a restart that fails takes the port back, so no route here stops it (SPEC)
function createServiceApi(dependencies: ServiceApiDependencies): Hono {
  const api = new Hono();

  api.get("/api/server", () => readServer(dependencies));
  api.post("/api/autostart", (context) =>
    saveSwitch(context, AUTOSTART_WORDING, findAutostart(dependencies.service)),
  );
  api.post("/api/shortcut", (context) =>
    saveSwitch(context, SHORTCUT_WORDING, findShortcut(dependencies.service)),
  );
  api.post("/api/shortcut-offer", (context) => answerShortcutOffer(context, dependencies));
  api.post("/api/restart", (context) => restartProxy(context, dependencies));

  return api;
}

async function readServer(dependencies: ServiceApiDependencies): Promise<Response> {
  const { server, service } = dependencies;
  const facts =
    service === undefined
      ? server
      : {
          ...server,
          pid: service.pid,
          mode: service.mode,
          startedAt: service.startedAt,
          autostart: await service.autostart.read(),
          ...(service.shortcut === undefined ? {} : { shortcut: await service.shortcut.read() }),
          ...(service.shortcutOffer === undefined
            ? {}
            : { shortcutOffer: await service.shortcutOffer.read() }),
        };
  const response = composeSuccess("server.read", facts);

  return response;
}

// why: "Not now" on the page's first-run banner; the choice is kept so the banner never returns (SPEC 2)
async function answerShortcutOffer(
  context: Context,
  dependencies: ServiceApiDependencies,
): Promise<Response> {
  const offer = dependencies.service?.shortcutOffer;

  if (offer === undefined) {
    const unmanaged = composeFailure(ACTION_OFFER, context.req.path, {
      status: STATUS_UNAVAILABLE,
      code: "UNAVAILABLE",
      title: "The shortcut offer is not available",
      detail: "this server was started without a service to manage",
    });

    return unmanaged;
  }

  const written = await offer.answer();

  if (!written.isOk) {
    const failed = composeFailure(ACTION_OFFER, context.req.path, {
      status: STATUS_INTERNAL,
      code: "INTERNAL",
      title: "The answer was not saved",
      detail: written.error.reason,
      errors: [{ field: "choices.json", reason: written.error.reason, fix: written.error.fix }],
    });

    return failed;
  }

  const answered = composeSuccess(ACTION_OFFER, { shortcutOffer: "answered" });

  return answered;
}

function restartProxy(context: Context, dependencies: ServiceApiDependencies): Response {
  const { service } = dependencies;

  if (service?.mode === "foreground") {
    const inTerminal = composeFailure(ACTION_RESTART, context.req.path, {
      status: STATUS_CONFLICT,
      code: "CONFLICT",
      title: "The proxy runs in a terminal",
      detail: "a proxy started with --foreground belongs to its terminal",
      errors: [
        {
          field: "mode",
          reason: "the proxy runs in a terminal",
          fix: "press Ctrl+C in its terminal, then run flex-patchbay again",
        },
      ],
    });

    return inTerminal;
  }

  const restart = service?.restart;

  if (service === undefined || restart === undefined) {
    const unmanaged = composeFailure(ACTION_RESTART, context.req.path, {
      status: STATUS_UNAVAILABLE,
      code: "UNAVAILABLE",
      title: "Restart is not available",
      detail: "this server was started without a service to manage",
    });

    return unmanaged;
  }

  setTimeout(restart, RESTART_AFTER_ANSWER_MS);
  const accepted = composeSuccess(
    ACTION_RESTART,
    { pid: service.pid, startedAt: service.startedAt },
    STATUS_ACCEPTED,
  );

  return accepted;
}

function findAutostart(service: ServiceControl | undefined): SystemSwitch | undefined {
  const found =
    service === undefined
      ? undefined
      : { target: service.autostart, onChange: service.onAutostartChange };

  return found;
}

function findShortcut(service: ServiceControl | undefined): SystemSwitch | undefined {
  const shortcut = service?.shortcut;
  const onChange = service?.onShortcutChange ?? (() => undefined);
  const found = shortcut === undefined ? undefined : { target: shortcut, onChange };

  return found;
}

// why: Start with the system and the app shortcut are per-user entries with one contract, so one route shape answers both
async function saveSwitch(
  context: Context,
  wording: SwitchWording,
  systemSwitch: SystemSwitch | undefined,
): Promise<Response> {
  const body = await readBody(context);
  const enabled = body.isOk ? body.value.enabled : undefined;

  if (typeof enabled !== "boolean") {
    const invalid = composeFailure(wording.action, context.req.path, {
      status: STATUS_BAD_REQUEST,
      code: "INVALID_INPUT",
      title: wording.changeTitle,
      detail: "enabled must be true or false",
    });

    return invalid;
  }

  if (systemSwitch === undefined) {
    const unmanaged = composeFailure(wording.action, context.req.path, {
      status: STATUS_UNAVAILABLE,
      code: "UNAVAILABLE",
      title: `${wording.name} is not available`,
      detail: "this server was started without a service to manage",
    });

    return unmanaged;
  }

  const response = await changeSwitch(context, wording, systemSwitch, enabled);

  return response;
}

async function changeSwitch(
  context: Context,
  wording: SwitchWording,
  systemSwitch: SystemSwitch,
  enabled: boolean,
): Promise<Response> {
  const { target } = systemSwitch;
  const current = await target.read();

  if (current.state === "unavailable") {
    const blocked = composeFailure(wording.action, context.req.path, {
      status: STATUS_CONFLICT,
      code: "CONFLICT",
      title: `${wording.name} needs a global install`,
      detail: current.reason,
      errors: [
        { field: "enabled", reason: current.reason, fix: `run "${current.installCommand}"` },
      ],
    });

    return blocked;
  }

  const changed = enabled ? await target.enable() : await target.disable();

  if (!changed.isOk) {
    const failed = composeFailure(wording.action, context.req.path, {
      status: STATUS_INTERNAL,
      code: "INTERNAL",
      title: wording.changeTitle,
      detail: changed.reason,
      errors: [{ field: "enabled", reason: changed.reason, fix: changed.fix }],
    });

    return failed;
  }

  systemSwitch.onChange(changed.value);
  const answer =
    changed.desktopFailure === undefined
      ? changed.value
      : { ...changed.value, desktopFailure: changed.desktopFailure };
  const saved = composeSuccess(wording.action, answer);

  return saved;
}

export type { ServerFacts, ServiceApiDependencies, ServiceControl };
export { createServiceApi };
