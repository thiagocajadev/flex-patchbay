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

## Research Findings

- **Cerebras has no permanent free tier** (2026-11-21, land, tool): a 5 USD trial credit after adding a payment method, valid 30 days. Read on `inference-docs.cerebras.ai/support/rate-limits` and `cerebras.ai/pricing`.
- **Mistral free API plan unverified** (2026-11-21, land, tool): `mistral.ai/pricing` and `docs.mistral.ai` describe no free API plan and no limits; the old tier pages return 404. A third-party article from October 2026 says a free mode still issues keys without a card.
- **Gemini free tier** (2026-11-21, land, tool): exists; numeric limits show only inside AI Studio; free-tier content is used to improve Google products. Read on `ai.google.dev/gemini-api/docs/rate-limits` and `/pricing`.
- **Cloudflare Workers AI free allocation** (2026-11-21, land, tool): 10,000 neurons per day, shared across models, with an OpenAI-compatible endpoint. Read on `developers.cloudflare.com/workers-ai/platform/pricing/`.
- **GitHub Models retired** (2026-11-21, land, tool): retired on 2026-07-30, inference API included. Read on `docs.github.com/en/github-models`.
- **Reference experience in free-claude-code** (2026-11-21, land, model): the README describes an installer, a server that opens an Admin UI, and four sections: Providers (keys, custom providers with base URL and API format, a Test action), Model Config (default model, per-tier overrides, an ordered fallback list reordered by drag), Integrations (Connect and Disconnect per client) and Proxy Authentication (a bearer token). It does not state where settings are stored nor what Connect changes. The project is AGPL-3.0-only, so it stays a reference for the experience.
- **Node.js LTS lines** (2026-11-21, land, tool): 26.x (v26.13.1) is the newest LTS, then 24.x (v24.22.3) and 22.x. Read on `nodejs.org/dist/index.json`.
- **Node refuses type stripping in node_modules** (2026-11-21, Epic 1, tool): importing a `.ts` file from a package under `node_modules` throws `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` on v26.13.1, so a published package ships compiled JavaScript.
- **V8 JSON.parse error positions** (2026-11-21, Epic 1, tool): on Node 26 most messages end with `in JSON at position N (line L column C)`, but `Unexpected token 'x', ... is not valid JSON` and `Unexpected end of JSON input` carry no position. `settings.load.ts` locates those two itself.
