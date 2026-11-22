# Lessons Learned & Research

> Persistent repository for success patterns, technical research, and architecture decisions.
> Written at Phase END, when a cycle produced a lesson worth keeping. Read by `audit:`,
> which reports anything here that belongs in a skill instead.
> It holds the evidence and never the canon: a finding that became a rule goes up into the
> skill that owns that rule, and stays here only as the record of how it got there.
> It lives in the repository on purpose. A lesson written into the harness memory store instead
> is invisible to the team, to `audit:` and to git, and it does not survive the machine.
>
> **Entries.** One lesson per entry, with its date, the cycle that taught it, and its origin:
> `developer` (a person said it), `model` (the agent inferred it) or `tool` (a command measured
> it). A `model` entry is a hypothesis until a developer or a tool backs it.
> **Pruning.** At END, an entry whose reason no longer holds is deleted: the code it describes
> changed, the vocabulary it names is gone, or the canon now states it. Git keeps the history.
> **Promotion.** An entry becomes a rule in a skill or in `AGENTS.md` only by a developer's
> decision. Memory informs the next cycle; it never authorizes anything.

## Success Patterns

- **Newest LTS and latest stable** (2026-11-21, land, developer): the developer moved the stack from the versions of a sibling repository to the newest Node.js LTS line and the latest stable release of each package. Check `nodejs.org/dist/index.json` and `npm view <package> version` before declaring or adding a dependency.

- **Biome stays off Markdown** (2026-11-21, Epic 1, tool): Biome 2.6 formats `.md` files, and `biome check --write .` rewrote the spec-driven-guide managed `AGENTS.md`. `biome.json` excludes `**/*.md`, and excludes `scripts/bump.mjs` so it stays byte-identical to the kit copy.
- **Fresh-context review on the loader** (2026-11-21, Epic 1, tool): a reviewer given only the SPEC and the files found an unclosed `.env` quote that hid later keys, a UTF-8 BOM that broke the first key, and JSON errors with no line, all past a green suite of 21 tests.

- **Fresh-context review across protocols** (2026-11-21, Epic 4, tool): with 215 green tests, the reviewer still found defects that show only when one protocol meets another: Anthropic block indexes that skipped 0 behind a dropped OpenAI reasoning part, thinking signatures lost between Codex or Hermes and Anthropic, and parallel Codex calls split into separate messages. Each adapter test covered one protocol alone.
- **Advance the fallback iterator only after the yield** (2026-11-21, Epic 4, model): `renderInboundStream` calls `iterator.next()` after the chunk reaches the sink. Fetching the next engine event first would let the engine read `isCommitted()` before `markResponseSent` runs, and retry after bytes already left.

## Research Findings

- **Codex namespaced calls** (2026-11-21, Epic 4, tool): the Responses API reference gives `function_call` an optional `namespace` field next to a bare `name`, so a namespace tool is never composed as `ns.name`. The `codex-rs` serializer was not read (its path returned 404).

- **Epic 3 wire contracts** (2026-11-21, Epic 3, tool): `docs/wire-contracts.md` records the official harness and provider request shapes, stream events, error envelopes and model-list behavior that the integration adapters implement. Mistral's official Studio Agents quickstart uses `mistral-large-4`, confirming the preset alias. Groq ended free and developer access to two Llama models on 2026-08-16; the default preset now keeps only its documented GPT-OSS replacements (developer decision during TEST).
- **Anthropic redacted thinking** (2026-11-21, Epic 3, tool): a `redacted_thinking` block is opaque but must survive the canonical stream and be replayed intact on the next tool-use turn. Dropping it can make Anthropic reject the continuation. The fresh-context review caught this after the first green suite.
- **Cerebras has no permanent free tier** (2026-11-21, land, tool): a 5 USD trial credit after adding a payment method, valid 30 days. Read on `inference-docs.cerebras.ai/support/rate-limits` and `cerebras.ai/pricing`.
- **Mistral free API plan unverified** (2026-11-21, land and Epic 2, tool): `mistral.ai/pricing` has a Free plan for the Vibe product only; no official page read names a free API plan, and `docs.mistral.ai/deployment/laplateforme/tier/` returns 404. A third-party article from October 2026 says a free mode still issues keys without a card. The preset ships `paid` (developer decision, Epic 2 SPEC). `mistral-medium-3-5` is deprecated since 2026-10-31; current GA models are `mistral-large-4` and `mistral-small-2603` (model cards on `docs.mistral.ai/models/model-cards/`).
- **Preset facts** (2026-11-21, Epic 2, tool): base URLs, key variables and model ids of the 8 presets in `provider.registry.ts`, checked on official pages or live `/models` endpoints. NVIDIA: `integrate.api.nvidia.com/v1/models` lists ids in `vendor/model` form; the FAQ (`docs.api.nvidia.com/nim/docs/faq`) names free trial credits with no amount. OpenRouter: `openrouter.ai/api/v1/models` listed 11 `:free` ids, all with `tools`; free models allow 20 requests per minute and 50 per day, or 1000 per day after buying 10 credits (`openrouter.ai/docs/api-reference/limits`). Groq: production ids on `console.groq.com/docs/models`, all with tool use. Cerebras: only `gpt-oss-120b` and `qwen-3.8-27b` on shared inference. Cloudflare: base URL carries `{account_id}`, so the preset reads `CLOUDFLARE_ACCOUNT_ID` from `.env`; `glm-5.3` and `kimi-k2.6` need paid billing. Google: docs moved to `aistudio.google.com/docs/`; OpenAI-compatible base `generativelanguage.googleapis.com/v1beta/openai`, key `GEMINI_API_KEY`. Anthropic: docs moved to `platform.claude.com/docs/`; latest ids `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `anthropic-version` 2026-10-21; `claude-sonnet-4-5` reaches end of life on 2026-11-30.
- **Gemini free tier** (2026-11-21, land, tool): exists; numeric limits show only inside AI Studio; free-tier content is used to improve Google products. Read on `ai.google.dev/gemini-api/docs/rate-limits` and `/pricing`.
- **Cloudflare Workers AI free allocation** (2026-11-21, land, tool): 10,000 neurons per day, shared across models, with an OpenAI-compatible endpoint. Read on `developers.cloudflare.com/workers-ai/platform/pricing/`.
- **GitHub Models retired** (2026-11-21, land, tool): retired on 2026-07-30, inference API included. Read on `docs.github.com/en/github-models`.
- **Reference experience in free-claude-code** (2026-11-21, land, model): the README describes an installer, a server that opens an Admin UI, and four sections: Providers (keys, custom providers with base URL and API format, a Test action), Model Config (default model, per-tier overrides, an ordered fallback list reordered by drag), Integrations (Connect and Disconnect per client) and Proxy Authentication (a bearer token). It does not state where settings are stored nor what Connect changes. The project is AGPL-3.0-only, so it stays a reference for the experience.
- **Node.js LTS lines** (2026-11-21, land, tool): 26.x (v26.13.1) is the newest LTS, then 24.x (v24.22.3) and 22.x. Read on `nodejs.org/dist/index.json`.
- **Node refuses type stripping in node_modules** (2026-11-21, Epic 1, tool): importing a `.ts` file from a package under `node_modules` throws `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` on v26.13.1, so a published package ships compiled JavaScript.
- **V8 JSON.parse error positions** (2026-11-21, Epic 1, tool): on Node 26 most messages end with `in JSON at position N (line L column C)`, but `Unexpected token 'x', ... is not valid JSON` and `Unexpected end of JSON input` carry no position. `settings.load.ts` locates those two itself.
