import { type Context, Hono } from "hono";
import { composeFailure, composeSuccess } from "./api.envelope.ts";
import type { Autostart, AutostartState } from "./autostart.contract.ts";
import type { ServiceMode } from "./service.pid.ts";
import { readBody } from "./settings.api.ts";

type ServerFacts = { version: string; address: string; settingsDirectory: string };

type ServiceControl = {
  pid: number;
  mode: ServiceMode;
  startedAt: string;
  autostart: Autostart;
  onAutostartChange: (state: AutostartState) => void;
  // why: present only in service mode with a way to start the successor; a foreground proxy belongs to its terminal
  restart?: () => void;
};

type ServiceApiDependencies = { server: ServerFacts; service?: ServiceControl };

const ACTION_SAVE = "autostart.save";
const ACTION_RESTART = "service.restart";
const STATUS_ACCEPTED = 202;
const STATUS_BAD_REQUEST = 400;
const STATUS_CONFLICT = 409;
const STATUS_INTERNAL = 500;
const STATUS_UNAVAILABLE = 503;
// why: the restart closes every connection, so it waits until the 202 has left; the page then watches /api/server for the new pid
const RESTART_AFTER_ANSWER_MS = 200;

// why: the guard holds every route to the token and this machine's page; stopping the proxy stays in the CLI, and a restart that fails takes the port back, so no route here stops it (SPEC)
function createServiceApi(dependencies: ServiceApiDependencies): Hono {
  const api = new Hono();

  api.get("/api/server", () => readServer(dependencies));
  api.post("/api/autostart", (context) => saveAutostart(context, dependencies));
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
        };
  const response = composeSuccess("server.read", facts);

  return response;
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

async function saveAutostart(
  context: Context,
  dependencies: ServiceApiDependencies,
): Promise<Response> {
  const body = await readBody(context);
  const enabled = body.isOk ? body.value.enabled : undefined;

  if (typeof enabled !== "boolean") {
    const invalid = composeFailure(ACTION_SAVE, context.req.path, {
      status: STATUS_BAD_REQUEST,
      code: "INVALID_INPUT",
      title: "Start with the system was not changed",
      detail: "enabled must be true or false",
    });

    return invalid;
  }

  if (dependencies.service === undefined) {
    const unmanaged = composeFailure(ACTION_SAVE, context.req.path, {
      status: STATUS_UNAVAILABLE,
      code: "UNAVAILABLE",
      title: "Start with the system is not available",
      detail: "this server was started without a service to manage",
    });

    return unmanaged;
  }

  const response = await changeAutostart(context, dependencies.service, enabled);

  return response;
}

async function changeAutostart(
  context: Context,
  service: ServiceControl,
  enabled: boolean,
): Promise<Response> {
  const current = await service.autostart.read();

  if (current.state === "unavailable") {
    const blocked = composeFailure(ACTION_SAVE, context.req.path, {
      status: STATUS_CONFLICT,
      code: "CONFLICT",
      title: "Start with the system needs a global install",
      detail: current.reason,
      errors: [
        { field: "enabled", reason: current.reason, fix: `run "${current.installCommand}"` },
      ],
    });

    return blocked;
  }

  const changed = enabled ? await service.autostart.enable() : await service.autostart.disable();

  if (!changed.isOk) {
    const failed = composeFailure(ACTION_SAVE, context.req.path, {
      status: STATUS_INTERNAL,
      code: "INTERNAL",
      title: "Start with the system was not changed",
      detail: changed.reason,
      errors: [{ field: "enabled", reason: changed.reason, fix: changed.fix }],
    });

    return failed;
  }

  service.onAutostartChange(changed.value);
  const saved = composeSuccess(ACTION_SAVE, changed.value);

  return saved;
}

export type { ServerFacts, ServiceApiDependencies, ServiceControl };
export { createServiceApi };
