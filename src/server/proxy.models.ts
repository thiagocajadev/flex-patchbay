import type { RouteSetting } from "./route.resolve.ts";

type ListedModel = {
  id: string;
  object: "model";
  type: "model";
  display_name: string;
  created: number;
  created_at: string;
  owned_by: string;
};

type ModelList = {
  object: "list";
  data: ListedModel[];
  has_more: false;
  first_id: string | null;
  last_id: string | null;
};

const OWNER = "flex-patchbay";
const WILDCARD_SUFFIX = "*";
const CATCH_ALL = "*";
// why: Codex and Hermes must ask for one model name, and any name reaches the catch-all route (Routes screen SPEC)
const AUTO_MODEL = "auto";
const MILLISECONDS_PER_SECOND = 1000;

// why: one body that both the Anthropic and the OpenAI model-list parsers accept (Epic 5 SPEC)
function buildModelList(routes: readonly RouteSetting[], now: number): ModelList {
  const names = routes.map((route) => route.model);
  const autoNames = names.includes(CATCH_ALL) ? [AUTO_MODEL] : [];
  const ids = [
    ...new Set([...names.filter((model) => !model.endsWith(WILDCARD_SUFFIX)), ...autoNames]),
  ];
  const createdAt = new Date(now).toISOString();
  const created = Math.floor(now / MILLISECONDS_PER_SECOND);
  const models = ids.map<ListedModel>((id) => ({
    id,
    object: "model",
    type: "model",
    display_name: id,
    created,
    created_at: createdAt,
    owned_by: OWNER,
  }));
  const list: ModelList = {
    object: "list",
    data: models,
    has_more: false,
    first_id: models.at(0)?.id ?? null,
    last_id: models.at(-1)?.id ?? null,
  };

  return list;
}

export type { ListedModel, ModelList };
export { buildModelList };
