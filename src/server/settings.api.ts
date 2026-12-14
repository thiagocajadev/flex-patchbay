import { type Context, Hono } from "hono";
import type { TokenReader } from "./access.token.ts";
import {
  type ApiProblem,
  composeFailure,
  composeSuccess,
  describeSettingsIssue,
} from "./api.envelope.ts";
import type { CooldownTracker } from "./fallback.policy.ts";
import { isRecord } from "./inbound.contract.ts";
import { addBindings, type KeyRing, readOrigin } from "./key.binding.ts";
import { activateProvider } from "./provider.activate.ts";
import { checkProviders } from "./provider.check.ts";
import { saveFreeModels } from "./provider.freelist.ts";
import { syncFreeListsForKey } from "./provider.freesync.ts";
import {
  BASE_URL_VARIABLE,
  buildProviderRegistry,
  fillBaseUrl,
  PROVIDER_PRESETS,
  type Provider,
  type ProviderSetting,
} from "./provider.registry.ts";
import type { RouteSetting } from "./route.resolve.ts";
import { redactSecrets } from "./secret.redact.ts";
import type { SettingsResult } from "./settings.contract.ts";
import type { SettingsService, SettingsView } from "./settings.service.ts";
import type { StatusRecorder } from "./status.recorder.ts";
import type { UpstreamTransport } from "./upstream.contract.ts";

type SettingsApiDependencies = {
  settings: SettingsService;
  readToken: TokenReader;
  recorder: StatusRecorder;
  cooldowns: CooldownTracker;
  transport: UpstreamTransport;
};

type SettingsPage = SettingsView & { presetIds: string[] };

type BodyResult =
  | { isOk: true; value: Record<string, unknown> }
  | { isOk: false; problem: ApiProblem };

const STATUS_BAD_REQUEST = 400;
const STATUS_NOT_FOUND = 404;
const STATUS_CONFLICT = 409;
const STATUS_UNAVAILABLE = 503;
const CHECK_TIMEOUT_MS = 20_000;
const LINE_BREAK = /[\r\n]/;
const PRESET_IDS = PROVIDER_PRESETS.map((preset) => preset.id);

function createSettingsApi(dependencies: SettingsApiDependencies): Hono {
  const api = new Hono();

  api.get("/api/session", (context) => readSession(context, dependencies));
  api.get("/api/settings", (context) => readSettingsPage(context, dependencies, "settings.read"));
  api.put("/api/keys/:name", (context) => saveKey(context, dependencies));
  api.delete("/api/keys/:name", (context) => deleteKey(context, dependencies));
  api.post("/api/providers/:id/check", (context) => checkOneProvider(context, dependencies));
  api.post("/api/providers/:id/detect", (context) => detectProviderModels(context, dependencies));
  api.put("/api/providers", (context) => saveProviderList(context, dependencies));
  api.put("/api/routes", (context) => saveRouteList(context, dependencies));
  api.get("/api/status", () => readStatus(dependencies));

  return api;
}

// why: the guard serves this route only to a page session or the token itself, for the Harnesses copy button; no CORS header lets another site read it
async function readSession(
  context: Context,
  dependencies: SettingsApiDependencies,
): Promise<Response> {
  const action = "session.read";
  const token = await dependencies.readToken();
  const response = token.isOk
    ? composeSuccess(action, { token: token.value })
    : composeFailure(action, context.req.path, {
        ...describeSettingsIssue(token.error, STATUS_UNAVAILABLE, "UNAVAILABLE"),
        title: "The access token cannot be read",
      });

  return response;
}

// why: an upstream error is redacted against its own provider's key only, so the served copy is redacted against every known key
async function readStatus(dependencies: SettingsApiDependencies): Promise<Response> {
  const loaded = await dependencies.settings.load();
  const secrets = loaded.isOk ? Object.values(loaded.value.keys.values) : [];
  const hide = (text: string | undefined) =>
    text === undefined ? undefined : redactSecrets(text, secrets);
  const requests = dependencies.recorder.list().map((record) => ({
    ...record,
    detail: hide(record.detail),
    attempts: record.attempts.map((attempt) => ({ ...attempt, detail: hide(attempt.detail) })),
  }));
  const status = composeSuccess("status.read", {
    requests,
    cooldowns: dependencies.cooldowns.list(),
  });

  return status;
}

async function readSettingsPage(
  context: Context,
  dependencies: SettingsApiDependencies,
  action: string,
): Promise<Response> {
  const view = await dependencies.settings.read();
  const response = view.isOk
    ? composeSuccess(action, toSettingsPage(view.value))
    : composeFailure(
        action,
        context.req.path,
        describeSettingsIssue(view.error, STATUS_CONFLICT, "CONFLICT"),
      );

  return response;
}

// why: the page shows only whether a key is set; a key value never leaves the server (context.md, Decisions)
async function saveKey(context: Context, dependencies: SettingsApiDependencies): Promise<Response> {
  const action = "keys.save";
  const name = context.req.param("name") ?? "";
  const known = await findKnownVariable(context, dependencies, action, name);

  if (known !== undefined) {
    return known;
  }

  const body = await readBody(context);
  const value = body.isOk ? body.value.value : undefined;

  if (!body.isOk || typeof value !== "string" || value.trim() === "" || LINE_BREAK.test(value)) {
    const invalid = composeFailure(action, context.req.path, {
      status: STATUS_BAD_REQUEST,
      code: "INVALID_INPUT",
      title: "The key was not saved",
      detail: "value must be a non-empty string on one line",
    });

    return invalid;
  }

  const saved = await dependencies.settings.setKey(name, value.trim());

  if (saved.isOk) {
    await syncFreeListsForKey({
      settings: dependencies.settings,
      transport: dependencies.transport,
      variable: name,
      signal: AbortSignal.any([context.req.raw.signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]),
    });
  }

  const response = await answerWithView(context, dependencies, action, saved);

  return response;
}

async function deleteKey(
  context: Context,
  dependencies: SettingsApiDependencies,
): Promise<Response> {
  const action = "keys.delete";
  const name = context.req.param("name") ?? "";
  const known = await findKnownVariable(context, dependencies, action, name);

  if (known !== undefined) {
    return known;
  }

  const removed = await dependencies.settings.removeKey(name);
  const response = await answerWithView(context, dependencies, action, removed);

  return response;
}

// why: default deny, so the page can write only the variables a provider declares, never PATH or NODE_OPTIONS
async function findKnownVariable(
  context: Context,
  dependencies: SettingsApiDependencies,
  action: string,
  name: string,
): Promise<Response | undefined> {
  const view = await dependencies.settings.read();

  if (!view.isOk) {
    const unreadable = composeFailure(
      action,
      context.req.path,
      describeSettingsIssue(view.error, STATUS_CONFLICT, "CONFLICT"),
    );

    return unreadable;
  }

  const isKnown = view.value.variables.some((variable) => variable.name === name);

  if (isKnown) {
    return undefined;
  }

  const unknown = composeFailure(action, context.req.path, {
    status: STATUS_NOT_FOUND,
    code: "NOT_FOUND",
    title: "Unknown variable",
    detail: `no provider declares the variable "${name}"`,
  });

  return unknown;
}

async function answerWithView(
  context: Context,
  dependencies: SettingsApiDependencies,
  action: string,
  changed: SettingsResult<undefined>,
): Promise<Response> {
  if (!changed.isOk) {
    const failed = composeFailure(
      action,
      context.req.path,
      describeSettingsIssue(changed.error, STATUS_BAD_REQUEST, "INVALID_INPUT"),
    );

    return failed;
  }

  const response = await readSettingsPage(context, dependencies, action);

  return response;
}

async function detectProviderModels(
  context: Context,
  dependencies: SettingsApiDependencies,
): Promise<Response> {
  const action = "providers.detect";
  const activated = await activateProvider({
    settings: dependencies.settings,
    transport: dependencies.transport,
    providerId: context.req.param("id") ?? "",
    signal: context.req.raw.signal,
  });
  const response = activated.isOk
    ? await readSettingsPage(context, dependencies, action)
    : composeFailure(action, context.req.path, activated.problem);

  return response;
}

async function checkOneProvider(
  context: Context,
  dependencies: SettingsApiDependencies,
): Promise<Response> {
  const action = "providers.check";
  const loaded = await dependencies.settings.load();

  if (!loaded.isOk) {
    const unreadable = composeFailure(
      action,
      context.req.path,
      describeSettingsIssue(loaded.error, STATUS_CONFLICT, "CONFLICT"),
    );

    return unreadable;
  }

  const registry = buildProviderRegistry(loaded.value.settings.providers);
  const provider = registry.isOk ? registry.value.get(context.req.param("id") ?? "") : undefined;

  if (provider === undefined) {
    const missing = composeFailure(action, context.req.path, {
      status: STATUS_NOT_FOUND,
      code: "NOT_FOUND",
      title: "Unknown provider",
      detail: `no provider has the id "${context.req.param("id")}"`,
    });

    return missing;
  }

  const trial = await readTrialValues(context, provider);

  if (!trial.isOk) {
    const invalid = composeFailure(action, context.req.path, trial.problem);

    return invalid;
  }

  const [checked] = await checkProviders(
    new Map([[provider.id, provider]]),
    bindTrialValues(loaded.value.keys, provider, trial.value),
    {
      transport: dependencies.transport,
      signal: AbortSignal.any([context.req.raw.signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]),
    },
  );
  const { freeModels, ...reported } = checked ?? {
    provider: provider.id,
    key: "unverified",
    models: [],
  };

  if (freeModels !== undefined) {
    await saveFreeModels(dependencies.settings, { providerId: provider.id, models: freeModels });
  }

  const response = composeSuccess(action, reported);

  return response;
}

// why: a pasted key is tested before it is saved, and whoever pastes a value knows it, so the check binds only the pasted values to this provider's host; a stored key still needs its own binding
function bindTrialValues(
  ring: KeyRing,
  provider: Provider,
  trial: Readonly<Record<string, string>>,
): KeyRing {
  const values = { ...ring.values, ...trial };
  const origin = readOrigin(fillBaseUrl(provider, values));
  const entries = Object.entries(trial).map(([variable, value]) => ({ variable, origin, value }));
  const bound: KeyRing = { values, bindings: addBindings(ring.bindings, entries) };

  return bound;
}

// why: a pasted key is tested before it is saved, so the body may carry values that are not in .env yet
async function readTrialValues(
  context: Context,
  provider: Provider,
): Promise<{ isOk: true; value: Record<string, string> } | { isOk: false; problem: ApiProblem }> {
  const text = await context.req.text();

  if (text.trim() === "") {
    const empty = { isOk: true as const, value: {} };

    return empty;
  }

  const body = parseBody(text);
  const values = body.isOk ? (body.value.values ?? {}) : undefined;
  const allowed = new Set([
    ...(provider.keyVariable === undefined ? [] : [provider.keyVariable]),
    ...[...provider.baseUrl.matchAll(BASE_URL_VARIABLE)].map((match) => match[1] ?? ""),
  ]);
  const isValid =
    isRecord(values) &&
    Object.entries(values).every(
      ([name, value]) =>
        allowed.has(name) &&
        typeof value === "string" &&
        value.trim() !== "" &&
        !LINE_BREAK.test(value),
    );

  if (!isValid) {
    const invalid = {
      isOk: false as const,
      problem: {
        status: STATUS_BAD_REQUEST,
        code: "INVALID_INPUT" as const,
        title: "The provider was not checked",
        detail: `values may only set ${[...allowed].join(", ")}, each as a non-empty string on one line`,
      },
    };

    return invalid;
  }

  const trimmed = Object.fromEntries(
    Object.entries(values as Record<string, string>).map(([name, value]) => [name, value.trim()]),
  );
  const accepted = { isOk: true as const, value: trimmed };

  return accepted;
}

async function saveProviderList(
  context: Context,
  dependencies: SettingsApiDependencies,
): Promise<Response> {
  const response = await saveSection(context, "providers.save", "providers", (list) =>
    dependencies.settings.saveProviders(list as ProviderSetting[]),
  );

  return response;
}

async function saveRouteList(
  context: Context,
  dependencies: SettingsApiDependencies,
): Promise<Response> {
  const response = await saveSection(context, "routes.save", "routes", (list) =>
    dependencies.settings.saveRoutes(list as RouteSetting[]),
  );

  return response;
}

// why: only the array shape is checked here; validateSections checks every field and names its key path
async function saveSection(
  context: Context,
  action: string,
  field: "providers" | "routes",
  save: (list: unknown[]) => Promise<SettingsResult<SettingsView>>,
): Promise<Response> {
  const body = await readBody(context);
  const list = body.isOk ? body.value[field] : undefined;

  if (!Array.isArray(list)) {
    const invalid = composeFailure(action, context.req.path, {
      status: STATUS_BAD_REQUEST,
      code: "INVALID_INPUT",
      title: "The settings were not saved",
      detail: `the body must be an object whose "${field}" is an array`,
    });

    return invalid;
  }

  const saved = await save(list);
  const response = saved.isOk
    ? composeSuccess(action, toSettingsPage(saved.value))
    : composeFailure(
        action,
        context.req.path,
        describeSettingsIssue(saved.error, STATUS_BAD_REQUEST, "INVALID_INPUT"),
      );

  return response;
}

async function readBody(context: Context): Promise<BodyResult> {
  const text = await context.req.text();
  const body = parseBody(text);

  return body;
}

function parseBody(text: string): BodyResult {
  const invalid: BodyResult = {
    isOk: false,
    problem: {
      status: STATUS_BAD_REQUEST,
      code: "INVALID_INPUT",
      title: "The request was not understood",
      detail: "the body must be a JSON object",
    },
  };

  try {
    const parsed: unknown = JSON.parse(text);
    const body: BodyResult = isRecord(parsed) ? { isOk: true, value: parsed } : invalid;

    return body;
  } catch {
    return invalid;
  }
}

function toSettingsPage(view: SettingsView): SettingsPage {
  const page: SettingsPage = { ...view, presetIds: PRESET_IDS };

  return page;
}

export type { BodyResult, SettingsApiDependencies, SettingsPage };
export { createSettingsApi, readBody };
