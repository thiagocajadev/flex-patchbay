import type { AddressInfo } from "node:net";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createAdaptorServer, type ServerType } from "@hono/node-server";
import { Hono } from "hono";
import { createAccessApi, createPageEntry } from "./access.api.ts";
import { type AccessRefusal, createAccessGuard } from "./access.guard.ts";
import { createPageAccess, type PageAccess } from "./access.page.ts";
import { createTokenReader } from "./access.token.ts";
import { composeFailure } from "./api.envelope.ts";
import { readPageFile } from "./app.static.ts";
import type { InboundProtocol } from "./conversation.contract.ts";
import { createCooldownApi } from "./cooldown.api.ts";
import { releaseRestsOnSave } from "./cooldown.release.ts";
import { createCooldownTracker } from "./fallback.policy.ts";
import { createHarnessApi, createHarnessConnectors } from "./harness.api.ts";
import { createHarnessRefresher, watchSettingsChanges } from "./harness.refresh.ts";
import { composeProblemResponse } from "./proxy.errors.ts";
import { loadOfferedModels } from "./proxy.models.ts";
import { createProxyRoutes } from "./proxy.routes.ts";
import { watchKeyAdditions } from "./route.autoadd.ts";
import type { CredentialStore } from "./secret.credentials.ts";
import { createSystemKeychain, type Keychain } from "./secret.keychain.ts";
import { createSecretVault } from "./secret.vault.ts";
import { createServiceApi, type ServiceControl } from "./service.api.ts";
import type { ServiceLog } from "./service.log.ts";
import { createSettingsApi } from "./settings.api.ts";
import { createSettingsService, type SettingsService } from "./settings.service.ts";
import { createStatusRecorder, type StatusRecorder } from "./status.recorder.ts";
import type { UpstreamTransport } from "./upstream.contract.ts";
import { createUsageCounter } from "./usage.counter.ts";

type AppOptions = {
  settingsDirectory: string;
  version: string;
  address: string;
  webRoot?: string;
  transport?: UpstreamTransport;
  environment?: Readonly<Record<string, string | undefined>>;
  homeDirectory?: string;
  keychain?: Keychain;
  credentialStore?: CredentialStore;
  service?: ServiceControl;
  log?: ServiceLog;
  refreshesHarnessesOnStart?: boolean;
  pageAccess?: PageAccess;
  recorder?: StatusRecorder;
};

type ListenOptions = Omit<AppOptions, "address"> & { port: number };

type Listening =
  | {
      isOk: true;
      address: string;
      close: () => Promise<void>;
      mintPageCode: () => string;
      countInFlight: () => number;
    }
  | { isOk: false; reason: string; fix: string };

const LOOPBACK_HOST = "127.0.0.1";
const STATUS_NOT_FOUND = 404;
const STATUS_UNAVAILABLE = 503;
const STATUS_INTERNAL = 500;
const DEFAULT_WEB_ROOT = fileURLToPath(new URL("../../dist/web/", import.meta.url));
const CONVERSATION_PATHS: ReadonlyMap<string, InboundProtocol> = new Map([
  ["/v1/messages", "anthropic-messages"],
  ["/v1/chat/completions", "openai-chat"],
  ["/v1/responses", "openai-responses"],
]);
const PAGE_NOT_BUILT =
  'The settings page is not built. Run "npm run build", or "npm run dev:web" while developing.';

function createApp(options: AppOptions): Hono {
  const vault = createSecretVault({
    directory: options.settingsDirectory,
    keychain: options.keychain ?? createSystemKeychain(),
  });
  const readToken = createTokenReader(vault);
  const plainSettings = bindKeysOnFirstLoad(
    createSettingsService(options.settingsDirectory, options.environment, vault),
    options.log,
  );
  const connectors = createHarnessConnectors({
    homeDirectory: options.homeDirectory ?? os.homedir(),
    settingsDirectory: options.settingsDirectory,
    vault,
    platform: process.platform,
    environment: options.environment ?? process.env,
    credentialStore: options.credentialStore,
  });
  const refresher = createHarnessRefresher({
    connectors,
    readTarget: async () => {
      const token = await readToken();
      const target = token.isOk
        ? {
            address: options.address,
            token: token.value,
            models: await loadOfferedModels(plainSettings.load),
          }
        : undefined;

      return target;
    },
    log: options.log,
  });
  const cooldowns = createCooldownTracker();
  const settings = watchSettingsChanges(
    watchKeyAdditions(releaseRestsOnSave(plainSettings, cooldowns)),
    refresher.refresh,
  );
  const recorder = options.recorder ?? createStatusRecorder();
  const transport = options.transport ?? { fetch };
  const pageAccess = options.pageAccess ?? createPageAccess();
  const app = new Hono();

  app.use(
    "*",
    createAccessGuard({
      address: options.address,
      readToken,
      pageAccess,
      onTokenRefused: (refusal) => recordTokenRefusal(recorder, refusal),
    }),
  );
  app.use("*", createPageEntry({ address: options.address, pageAccess }));
  app.route("/", createAccessApi({ address: options.address, pageAccess, readToken }));
  app.route(
    "/",
    createProxyRoutes({
      loadSettings: settings.load,
      cooldowns,
      recorder,
      transport,
      usage: createUsageCounter(options.settingsDirectory),
    }),
  );
  app.route(
    "/",
    createSettingsApi({
      settings,
      readToken,
      recorder,
      cooldowns,
      transport,
    }),
  );
  app.route("/", createCooldownApi(cooldowns));
  app.route(
    "/",
    createServiceApi({
      server: {
        version: options.version,
        address: options.address,
        settingsDirectory: options.settingsDirectory,
      },
      service: options.service,
    }),
  );
  app.route(
    "/",
    createHarnessApi({
      address: options.address,
      readToken,
      readOfferedModels: () => loadOfferedModels(settings.load),
      connectors,
    }),
  );
  app.all("/v1/*", (context) =>
    context.json(
      { error: { message: "unknown endpoint", type: "invalid_request_error" } },
      STATUS_NOT_FOUND,
    ),
  );
  app.all("/api/*", (context) =>
    composeFailure("api.unknown", context.req.path, {
      status: STATUS_NOT_FOUND,
      code: "NOT_FOUND",
      title: "Unknown endpoint",
      detail: `no settings endpoint answers ${context.req.method} ${context.req.path}`,
    }),
  );
  app.get("*", (context) => servePage(options.webRoot ?? DEFAULT_WEB_ROOT, context.req.path));
  app.onError((error, context) => {
    void options.log?.write(
      "request.error",
      `${context.req.method} ${context.req.path}: ${String(error)}`,
    );
    const failure = describeUnexpectedError(context.req.path);

    return failure;
  });

  // why: a file written by an older version or for other routes is brought up to date when the proxy starts, as after any save
  if (options.refreshesHarnessesOnStart) {
    void refresher.refresh().catch(() => undefined);
  }

  return app;
}

// why: the first read of the settings binds the keys saved before this version, inside the request that asked, so nothing writes the vault in the background
function bindKeysOnFirstLoad(
  settings: SettingsService,
  log: ServiceLog | undefined,
): SettingsService {
  let binding: Promise<void> | undefined;
  const bindOnce = () => {
    binding ??= settings.bindSavedKeys().then(async (bound) => {
      if (!bound.isOk) {
        await log?.write(
          "keys.bind",
          `saved keys were not bound to their hosts: ${bound.error.reason}. Fix: ${bound.error.fix}`,
        );
      }
    });

    return binding;
  };
  const bound: SettingsService = {
    ...settings,
    load: async () => {
      await bindOnce();
      const loaded = await settings.load();

      return loaded;
    },
    read: async () => {
      await bindOnce();
      const read = await settings.read();

      return read;
    },
  };

  return bound;
}

// why: a harness with a missing or wrong token is a setup mistake the user looks for on the Status screen; the body is never read, so the model is unknown
function recordTokenRefusal(recorder: StatusRecorder, refusal: AccessRefusal): void {
  const protocol = CONVERSATION_PATHS.get(refusal.path);

  if (protocol === undefined || refusal.method !== "POST") {
    return;
  }

  recorder
    .begin({ protocol, requestedModel: "", isStream: false })
    .finish({ status: refusal.status, detail: refusal.reason });
}

// why: an error thrown inside a route still answers in the envelope its caller parses, and its message stays out of the body
function describeUnexpectedError(requestPath: string): Response {
  if (requestPath.startsWith("/api/")) {
    const apiFailure = composeFailure("server.error", requestPath, {
      status: STATUS_INTERNAL,
      code: "INTERNAL",
      title: "The request failed",
      detail: "an unexpected error stopped the request",
    });

    return apiFailure;
  }

  const protocol = requestPath.startsWith("/v1/messages") ? "anthropic-messages" : "openai-chat";
  const proxyFailure = composeProblemResponse(protocol, {
    status: STATUS_INTERNAL,
    code: "UNAVAILABLE",
    message: "an unexpected error stopped the request",
  });

  return proxyFailure;
}

async function servePage(webRoot: string, requestPath: string): Promise<Response> {
  const page = await readPageFile(webRoot, requestPath);

  if (!page.isFound) {
    const index = await readPageFile(webRoot, "/");
    const missing = new Response(index.isFound ? "Not found" : PAGE_NOT_BUILT, {
      status: index.isFound ? STATUS_NOT_FOUND : STATUS_UNAVAILABLE,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });

    return missing;
  }

  const served = new Response(page.body, { headers: { "content-type": page.contentType } });

  return served;
}

// why: the proxy listens on loopback only, so no other machine on the network reaches the keys (Epic 5 SPEC)
// why: the app is built after the bind, so --port 0 gives the page and the harness files the port actually bound
function listenApp(options: ListenOptions): Promise<Listening> {
  let app: Hono | undefined;
  const pageAccess = options.pageAccess ?? createPageAccess();
  const recorder = createStatusRecorder();
  const server = createAdaptorServer({
    fetch: (request, environment) =>
      app === undefined
        ? new Response(null, { status: STATUS_UNAVAILABLE })
        : app.fetch(request, environment),
  });

  const listening = new Promise<Listening>((resolve) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      resolve(describeListenFailure(error, options.port));
    });
    server.listen(options.port, LOOPBACK_HOST, () => {
      const bound = server.address() as AddressInfo;
      const address = `http://${LOOPBACK_HOST}:${bound.port}`;

      app = createApp({ ...options, address, pageAccess, recorder });
      resolve({
        isOk: true,
        address,
        close: () => closeServer(server),
        mintPageCode: pageAccess.mintCode,
        countInFlight: recorder.countActive,
      });
    });
  });

  return listening;
}

function describeListenFailure(error: NodeJS.ErrnoException, port: number): Listening {
  const isPortTaken = error.code === "EADDRINUSE";
  const failed: Listening = isPortTaken
    ? {
        isOk: false,
        reason: `port ${port} on ${LOOPBACK_HOST} is already in use`,
        fix: "stop the program that uses it, or start with --port <number>",
      }
    : {
        isOk: false,
        reason: `the server could not listen on ${LOOPBACK_HOST}:${port} (${error.code ?? error.message})`,
        fix: "start with another --port <number>",
      };

  return failed;
}

function closeServer(server: ServerType): Promise<void> {
  const closed = new Promise<void>((resolve) => {
    if ("closeAllConnections" in server) {
      server.closeAllConnections();
    }

    server.close(() => resolve());
  });

  return closed;
}

export type { AppOptions, Listening, ListenOptions };
export { createApp, listenApp };
