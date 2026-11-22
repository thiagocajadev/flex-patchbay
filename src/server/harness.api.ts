import { type Context, Hono } from "hono";
import {
  type ApiProblem,
  composeFailure,
  composeSuccess,
  describeSettingsIssue,
} from "./api.envelope.ts";
import { createClaudeCodeConnector } from "./harness.claude-code.ts";
import { createCodexConnector } from "./harness.codex.ts";
import type { HarnessConnector, HarnessPlace } from "./harness.contract.ts";
import { createHermesConnector } from "./harness.hermes.ts";
import { isRecord } from "./inbound.contract.ts";

type HarnessApiDependencies = { connectors: readonly HarnessConnector[]; address: string };

type ModelResult = { isOk: true; value: string | undefined } | { isOk: false; problem: ApiProblem };

const STATUS_BAD_REQUEST = 400;
const STATUS_NOT_FOUND = 404;
const MAX_MODEL_LENGTH = 200;
// why: the model name lands in TOML, YAML and JSON files, and TOML refuses control characters and lone surrogates
const FIRST_PRINTABLE = 0x20;
const DELETE_CHARACTER = 0x7f;
const STATUS_CONFLICT = 409;

function createHarnessConnectors(place: HarnessPlace): HarnessConnector[] {
  const connectors = [
    createClaudeCodeConnector(place),
    createCodexConnector(place),
    createHermesConnector(place),
  ];

  return connectors;
}

function createHarnessApi(dependencies: HarnessApiDependencies): Hono {
  const api = new Hono();

  api.get("/api/harnesses", async () => {
    const views = await Promise.all(
      dependencies.connectors.map((connector) => connector.inspect(dependencies.address)),
    );
    const listed = composeSuccess("harnesses.read", views);

    return listed;
  });
  api.post("/api/harnesses/:id/preview", (context) =>
    withConnector(context, dependencies, "harnesses.preview", async (connector, model) =>
      composeSuccess(
        "harnesses.preview",
        connector.preview({ address: dependencies.address, model }),
      ),
    ),
  );
  api.post("/api/harnesses/:id/connect", (context) =>
    withConnector(context, dependencies, "harnesses.connect", async (connector, model) => {
      const connected = await connector.connect({ address: dependencies.address, model });
      const response = await answerWithView(
        context,
        dependencies,
        connector,
        "harnesses.connect",
        connected,
      );

      return response;
    }),
  );
  api.post("/api/harnesses/:id/disconnect", (context) =>
    withConnector(context, dependencies, "harnesses.disconnect", async (connector) => {
      const disconnected = await connector.disconnect(dependencies.address);
      const response = await answerWithView(
        context,
        dependencies,
        connector,
        "harnesses.disconnect",
        disconnected,
      );

      return response;
    }),
  );

  return api;
}

async function withConnector(
  context: Context,
  dependencies: HarnessApiDependencies,
  action: string,
  answer: (connector: HarnessConnector, model: string | undefined) => Promise<Response>,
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

  const response = await answer(connector, model.value);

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

async function answerWithView(
  context: Context,
  dependencies: HarnessApiDependencies,
  connector: HarnessConnector,
  action: string,
  changed: Awaited<ReturnType<HarnessConnector["connect"]>>,
): Promise<Response> {
  if (!changed.isOk) {
    const failed = composeFailure(action, context.req.path, {
      ...describeSettingsIssue(changed.error, STATUS_CONFLICT, "CONFLICT"),
      title: "The harness file was not changed",
    });

    return failed;
  }

  const view = await connector.inspect(dependencies.address);
  const answered = composeSuccess(action, view);

  return answered;
}

export type { HarnessApiDependencies };
export { createHarnessApi, createHarnessConnectors };
