# Tasks

> The team's queue and its record. Versioned: a backlog entry carries the
> reasoning behind a decision not yet taken, and no other file holds it.
> Session state, the current objective and the task in flight, lives in
> `session.md`, per developer.
> Recovery: if lost, ask the agent to read recent git commits and reconstruct.

## Backlog

<!-- - [TODO] description -->

### Epic 3: Integration

- [TODO] feat: read the official documentation of each harness (Claude Code, Codex, Hermes) and each provider preset, and record the wire contract each adapter must meet
- [TODO] feat: build the upstream client for OpenAI-compatible providers: request, streaming, tool calls, error classification
- [TODO] feat: build the upstream client for Anthropic Messages: request, streaming, tool calls, error classification
- [TODO] feat: build the provider check that sends one small request per configured key and reports which keys and models answer

### Epic 4: Application

- [TODO] feat: build the fallback engine that tries each entry of a chain in order under the policy, and stops retrying once the first streamed byte reached the harness. Before each attempt it checks `cooldownEndsAt` again, since an `auth` failure cools the whole provider in the middle of a chain `resolveRoute` already returned (Epic 2 review)
- [TODO] feat: translate inbound Anthropic Messages (Claude Code) to and from the canonical model, token counting included
- [TODO] feat: translate inbound OpenAI Chat Completions (Hermes and compatible harnesses) to and from the canonical model
- [TODO] feat: translate inbound OpenAI Responses (Codex) to and from the canonical model
- [TODO] feat: build the settings service that reads and writes keys in `.env` and providers and routes in the settings file, the one path the settings page and the CLI both use

### Epic 5: Delivery

- [TODO] feat: serve the proxy endpoints on `127.0.0.1`: `/v1/messages`, `/v1/chat/completions`, `/v1/responses` and `/v1/models`
- [TODO] feat: make `npx flex-patchbay` start the server and open the settings page in the browser
- [TODO] feat: build the settings page shell and the Providers screen: paste a key, test it, save it to `.env`. The SPEC of this task declares the language of the UI copy
- [TODO] feat: build the Routes screen: order the fallback chain for each model name, add and remove entries
- [TODO] feat: build the Harnesses screen: one card per harness with the settings that point it at the proxy, applied on request
- [TODO] feat: build the Status screen: recent requests, the provider that answered each one, providers in cooldown

### Epic 6: Hardening

- [TODO] feat: refuse requests from other web pages: bind to loopback only, check `Host` and `Origin`, require a local access token
- [TODO] feat: never expose a full key: the page masks keys, the settings API returns masked values only, and logs carry no key and no prompt content
- [TODO] feat: guard paid providers: a paid entry answers only when the settings opt in, with an optional daily request cap
- [TODO] feat: return one clear error when a whole chain fails, naming each provider tried and its reason
- [TODO] feat: enforce timeouts and cancel the upstream request when the harness disconnects

### Epic 7: Polish

- [TODO] feat: write the README and one setup guide per harness (Claude Code, Codex, Hermes)
- [TODO] feat: ship example settings for the pairings Hermes + Claude, Claude Code + Nemotron and Codex + Mistral
- [TODO] feat: write the provider notes: free-tier limits with the date checked, and the data-use terms of each provider
- [TODO] docs: choose the license and set `license` in `package.json`. Epic 1 left the field out because the choice is the developer's
- [TODO] feat: publish the first release to npm as `flex-patchbay`

## Done

<!-- - [DONE] description -->

- [DONE] feat: Epic 2, Domain, on 2026-11-21. The canonical conversation model with `collectStream`; the provider registry with 8 presets checked on official docs and live `/models` endpoints; routes from `settings.json` resolved by exact name, longest `*` pattern, then `"*"`; the fallback policy with cooldowns and `Retry-After`; validation of `providers` and `routes` with key paths in errors. Mistral ships `paid`, since no official page confirms a free API plan, and HTTP 402 cools the provider like 401 (developer decisions). A fresh-context review found a zero cooldown from `Retry-After: 1.5`, a misleading fix when Cloudflare lacks its account id, and silently ignored top-level typos, all fixed before END.
- [DONE] feat: Epic 1, Foundation, on 2026-11-21. The `flex-patchbay` package scaffold (bin with `--version` and `--help`, `tsc` and Vite build, Vitest, Biome), `npm run bump` from a versioned `scripts/bump.mjs`, the CI workflow (Ubuntu and Windows, Node 24 and 26), and settings loading from the per-user folder with errors that name the file, the line or key, and the fix. Node 26 installed by a global winget upgrade. A fresh-context review found three parsing bugs in the loader, fixed before END.
- [DONE] land: project inception on 2026-11-21. Vision, decisions, release `manual` and eol `lf` in `context.md`; stack in `stack.md`; 7 epics in this file; `.gitattributes` and `.editorconfig` from the LF recipe; `CHANGELOG.md` opened. No version yet: the first bump runs once Epic 1 creates `package.json`.
