import { type Context, Hono } from "hono";
import type { TokenReader } from "./access.token.ts";
import {
  type ApiProblem,
  composeFailure,
  composeSuccess,
  describeSettingsIssue,
} from "./api.envelope.ts";
import { createClaudeCodeConnector } from "./harness.claude-code.ts";
import { createCodexConnector } from "./harness.codex.ts";
import type {
  HarnessConnector,
  HarnessPlace,
  HarnessRequest,
  HarnessTarget,
} from "./harness.contract.ts";
import { createHermesConnector } from "./harness.hermes.ts";
import { createOpenCodeConnector } from "./harness.opencode.ts";
import { createRetrancaConnector } from "./harness.retranca.ts";
import { isRecord } from "./inbound.contract.ts";
import type { OfferedModel } from "./proxy.models.ts";
import { maskSecret } from "./secret.redact.ts";

type HarnessApiDependencies = {
  connectors: readonly HarnessConnector[];
  address: string;
  readToken: TokenReader;
  readOfferedModels: () => Promise<OfferedModel[]>;
};

type TargetResult = { isOk: true; value: HarnessTarget } | { isOk: false; response: Response };

type ModelResult = { isOk: true; value: string | undefined } | { isOk: false; problem: ApiProblem };

const STATUS_BAD_REQUEST = 400;
const STATUS_NOT_FOUND = 404;
const MAX_MODEL_LENGTH = 200;
// why: the model name lands in TOML, YAML and JSON files, and TOML refuses control characters and lone surrogates
const FIRST_PRINTABLE = 0x20;
const DELETE_CHARACTER = 0x7f;
const STATUS_CONFLICT = 409;
const STATUS_UNAVAILABLE = 503;

// why: Retranca runs only on Windows, and only a caller that hands over a credential store gets it, so tests never reach the real Credential Manager
function createHarnessConnectors(place: HarnessPlace): HarnessConnector[] {
  const connectors = [
    createClaudeCodeConnector(place),
    createCodexConnector(place),
    createHermesConnector(place),
    createOpenCodeConnector(place),
  ];
  const credentialStore = place.platform === "win32" ? place.credentialStore : undefined;

  if (credentialStore !== undefined) {
    connectors.push(createRetrancaConnector(credentialStore));
  }

  return connectors;
}

function createHarnessApi(dependencies: HarnessApiDependencies): Hono {
  const api = new Hono();

  api.get("/api/harnesses", (context) => listHarnesses(context, dependencies));
  api.get("/api/models", () => listOffered(dependencies));
  api.post("/api/harnesses/:id/preview", (context) =>
    withConnector(context, dependencies, "harnesses.preview", async (connector, request) =>
      composeSuccess(
        "harnesses.preview",
        connector.preview({ ...request, token: maskSecret(request.token) }),
      ),
    ),
  );
  api.post("/api/harnesses/:id/connect", (context) =>
    withConnector(context, dependencies, "harnesses.connect", async (connector, request) => {
      const connected = await connector.connect(request);
      const response = await answerWithView({
        context,
        connector,
        action: "harnesses.connect",
        changed: connected,
        target: request,
      });

      return response;
    }),
  );
  api.post("/api/harnesses/:id/disconnect", (context) =>
    withConnector(context, dependencies, "harnesses.disconnect", async (connector, request) => {
      const disconnected = await connector.disconnect(request.address);
      const response = await answerWithView({
        context,
        connector,
        action: "harnesses.disconnect",
        changed: disconnected,
        target: request,
      });

      return response;
    }),
  );

  return api;
}

async function listHarnesses(
  context: Context,
  dependencies: HarnessApiDependencies,
): Promise<Response> {
  const action = "harnesses.read";
  const target = await readTarget(context, dependencies, action);

  if (!target.isOk) {
    return target.response;
  }

  const views = await Promise.all(
    dependencies.connectors.map((connector) => connector.inspect(target.value)),
  );
  const listed = composeSuccess(action, views);

  return listed;
}

// why: the page offers the same names the proxy lists on /v1/models, so a harness never asks for one the proxy cannot route
async function listOffered(dependencies: HarnessApiDependencies): Promise<Response> {
  const models = await dependencies.readOfferedModels();
  const listed = composeSuccess("models.read", models);

  return listed;
}

// why: Connect writes the access token and the offered models into each harness, and inspect compares both to tell an outdated file
async function readTarget(
  context: Context,
  dependencies: HarnessApiDependencies,
  action: string,
): Promise<TargetResult> {
  const token = await dependencies.readToken();

  if (!token.isOk) {
    const unavailable: TargetResult = {
      isOk: false,
      response: composeFailure(action, context.req.path, {
        ...describeSettingsIssue(token.error, STATUS_UNAVAILABLE, "UNAVAILABLE"),
        title: "The access token cannot be read",
      }),
    };

    return unavailable;
  }

  const target: TargetResult = {
    isOk: true,
    value: {
      address: dependencies.address,
      token: token.value,
      models: await dependencies.readOfferedModels(),
    },
  };

  return target;
}

async function withConnector(
  context: Context,
  dependencies: HarnessApiDependencies,
  action: string,
  answer: (connector: HarnessConnector, request: HarnessRequest) => Promise<Response>,
): Promise<Response> {
  const connector = dependencies.connectors.find(
    (candidate) => candidate.id === context.req.param("id"),
  );

  if (connector === undefined) {
    const missing = composeFailure(action, context.req.path, {
      status: STATUS_NOT_FOUND,
      code: "NOT_FOUND",
      title: "Unknown harness",
      detail: `no harness has the id "${context.req.param("id")}"`,
    });

    return missing;
  }

  const model = await readModel(context);

  if (!model.isOk) {
    const invalid = composeFailure(action, context.req.path, model.problem);

    return invalid;
  }

  const target = await readTarget(context, dependencies, action);

  if (!target.isOk) {
    return target.response;
  }

  const response = await answer(connector, { ...target.value, model: model.value });

  return response;
}

async function readModel(context: Context): Promise<ModelResult> {
  const text = await context.req.text();
  const invalid: ModelResult = {
    isOk: false,
    problem: {
      status: STATUS_BAD_REQUEST,
      code: "INVALID_INPUT",
      title: "The harness was not changed",
      detail: `model must be text without control characters, at most ${MAX_MODEL_LENGTH} characters`,
    },
  };

  if (text.trim() === "") {
    const empty: ModelResult = { isOk: true, value: undefined };

    return empty;
  }

  try {
    const body: unknown = JSON.parse(text);
    const model = isRecord(body) ? body.model : undefined;
    const isValid =
      model === undefined ||
      (typeof model === "string" &&
        model.length <= MAX_MODEL_LENGTH &&
        !hasControlCharacter(model) &&
        model.isWellFormed());
    const read: ModelResult = isValid
      ? { isOk: true, value: model as string | undefined }
      : invalid;

    return read;
  } catch {
    return invalid;
  }
}

function hasControlCharacter(text: string): boolean {
  const hasControl = [...text].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    const isControl = code < FIRST_PRINTABLE || code === DELETE_CHARACTER;

    return isControl;
  });

  return hasControl;
}

async function answerWithView(answer: {
  context: Context;
  connector: HarnessConnector;
  action: string;
  changed: Awaited<ReturnType<HarnessConnector["connect"]>>;
  target: HarnessTarget;
}): Promise<Response> {
  const { context, connector, action, changed, target } = answer;

  if (!changed.isOk) {
    const failed = composeFailure(action, context.req.path, {
      ...describeSettingsIssue(changed.error, STATUS_CONFLICT, "CONFLICT"),
      title: "The harness file was not changed",
    });

    return failed;
  }

  const view = await connector.inspect(target);
  const answered = composeSuccess(action, view);

  return answered;
}

export type { HarnessApiDependencies };
export { createHarnessApi, createHarnessConnectors };
