# Changelog

This file records the notable changes to flex-patchbay, newest first. The format follows Keep a Changelog, and the project follows Semantic Versioning. `npm run bump <type>` promotes `## [Unreleased]` to a version on release.

## [Unreleased]

### Added

### Fixed

## [0.5.0] - 2026-11-22

### Added

- The proxy serves `/v1/messages`, `/v1/messages/count_tokens`, `/v1/chat/completions`, `/v1/responses` and `/v1/models` on `127.0.0.1`. Settings are read on every request, so a hand edit of `.env` or `settings.json` applies at once. Errors use each protocol's own envelope: 400 for a bad body, 404 for a model without a route, 429 with `retry-after` while the route cools down, 503 for a missing key or invalid settings (with `x-should-retry: false`), and 502 when the chain fails. A stream picks its HTTP status at the first content or failure, holding back leading pings for up to 45 seconds. `/v1/models` lists the route names in one body that both the Anthropic and the OpenAI clients accept.
- `npx flex-patchbay` starts the server on port 4180 and opens the settings page. `--port` or `FLEX_PATCHBAY_PORT` changes the port, `--no-open` skips the browser, and a port in use exits with code 1 and the fix. The settings API under `/api` answers in a `{ ok, meta, data }` envelope with RFC 9457 problem details, writes only the variables a provider declares, takes key values in the body only, and reports a key as set or not, never its value. The old `loadSettings` and `loadUserSettings` are gone, and the provider smoke script uses the settings service.
- The settings page, in English with a switch to Portuguese (pt-BR), in light and dark themes that follow the system. The Providers screen pastes a key into a password field, tests it before saving, saves it to `.env` and removes it. It also adds and removes custom providers, refusing an id a preset already uses.
- The Routes screen edits the fallback chain of each model name: reorder entries, add and remove entries and routes, and save the whole list at once. It marks entries whose provider has no key and checks names and chains before saving.
- The Harnesses screen connects Claude Code (the `env` block of `settings.json`), Codex (a marked `[model_providers.flex-patchbay]` block in `config.toml` plus the `flex-patchbay` profile) and Hermes (`model:` in `config.yaml`, edited with comments kept) to the proxy, after a preview of what will be written. The first Connect keeps a `.flex-patchbay.bak` copy of the file. Disconnect puts back the values from before the first Connect, leaves alone a value changed by hand, and keeps the file's byte order mark, line endings and indentation. `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `HERMES_HOME` are honored.
- The Status screen lists the last 100 requests with the provider that answered, each failed attempt and its reason, the result and the duration, plus the providers cooling down. It refreshes every 2 seconds. Requests refused before the chain, such as a model without a route, appear too.

### Fixed

- A `.env` file saved with a UTF-8 byte order mark, as Windows Notepad does, no longer hides its first key from the key store.

## [0.4.0] - 2026-11-21

### Added

- A fallback engine that tries each entry of a route in order under the fallback policy. Before every attempt it checks the provider's cooldown again, so a rejected key stops the rest of that provider's entries in the same chain. Retries stop once the first content byte reaches the harness. Until then the opening `message_start` is held, so an upstream error right after it still moves to the next entry. The proxy sends its own `ping` events while it waits, and they do not count as content.
- Inbound Anthropic Messages for Claude Code: requests, streamed and complete responses, and token counting translate to and from the canonical model. A route to Anthropic counts tokens natively. Any other route, or a failed native count, gets a deterministic estimate documented in `docs/wire-contracts.md`. The `thinking` field is honored. Anthropic server tools return a clear unsupported-feature error.
- Inbound OpenAI Chat Completions for Hermes and compatible harnesses. Every stream ends with a usage chunk and `[DONE]`, and reasoning comes back as `reasoning_content`. The parser accepts the shapes these harnesses send: text-part arrays for system and tool content, empty tool arguments, and images as `data:` URLs.
- Inbound OpenAI Responses for Codex. Each tool call arrives complete in `response.output_item.done`, and every stream ends with `response.completed`. Namespace tools map both ways through the `namespace` field. Parallel tool calls reach the upstream as one assistant message. Hosted tools such as `web_search` return a clear unsupported-feature error. A signed Anthropic thinking block travels through `encrypted_content` and is replayed intact on the next turn.
- A settings service that the settings page and the CLI will both use. It reads providers and routes, and writes them with validation and an atomic file swap. The view reports whether each key variable is set, never its value. Keys go through one key store with `get`, `set` and `remove`, so the backend can be swapped later. The first backend is `.env`: it keeps unrelated lines and each rewritten key on its own line, and a value set in the process environment wins over the file.

## [0.3.0] - 2026-11-21

### Added

- Wire contracts for Claude Code, Codex and Hermes, plus the eight provider presets, recorded with request, streaming, error and model-list behavior in `docs/wire-contracts.md`.
- A shared upstream streaming layer with SSE parsing, failure classification and secret redaction, including full short keys and echoed key fragments.
- OpenAI-compatible and Anthropic Messages upstream clients that map canonical conversations, tool calls, reasoning and usage to streaming provider requests and responses. Anthropic redacted thinking survives a tool-use round trip.
- A provider check that validates configured keys, lists available models where supported, and uses a one-token completion where a private model list is unavailable. `npm run smoke:providers` runs the optional live check. The default Groq preset now contains the two supported GPT-OSS models for free and developer tiers.

## [0.2.0] - 2026-11-21

### Added

- A canonical conversation model that every protocol adapter will translate to and from: requests, messages with text, image, reasoning, tool call and tool result parts, responses, usage and stream events. `collectStream` assembles a full response from stream events and returns an error, not an exception, when a tool call carries invalid JSON.
- A provider registry with presets for NVIDIA NIM, OpenRouter, Groq, Mistral, Cerebras, Cloudflare Workers AI, Google AI Studio and Anthropic. Base URLs, key variables and model ids were checked on official docs on 2026-11-21. `settings.json` can override any preset field or add a custom provider. A base URL can read a value from `.env`, as Cloudflare does for the account id.
- Routes in `settings.json` map the model name a harness asks for to an ordered chain of provider and model. An exact name wins over a pattern ending in `*`, the longest pattern wins, and `"*"` catches the rest. Entries without their `.env` values are skipped, and the error names the variables to set.
- A fallback policy that classifies upstream failures and decides the next step. A rate limit cools the provider and model for the time `Retry-After` gives, or 60 seconds. A rejected key or exhausted credit (401, 402, 403) cools the whole provider for 5 minutes. A server or network error retries once, then moves on. A failure after the first streamed byte always stops. When every entry of a chain is cooling down, the request fails at once and names when each one frees.
- Settings validation for `providers` and `routes`: an unknown field, an unknown provider in a chain or an incomplete custom provider returns an error with the file, the key path (such as `routes[1].chain[0].provider`) and the fix.

## [0.1.0] - 2026-11-21

### Added

- Project inception: the vision (an npm package that starts a local proxy and a settings page, connecting any agent harness to any model provider with fallback across free tiers), the declared stack, LF line endings, and a backlog of 7 epics and 32 tasks.
- Package scaffold: one package with `src/server` (CLI and settings logic, compiled by `tsc`) and `src/web` (the settings page, built by Vite). The `flex-patchbay` bin answers `--version` and `--help`. `npm run build`, `npm test` and `npm run lint` run on TypeScript 7, Vitest and Biome. Only `dist/` ships to npm, and the package runs on Node 24.12 or later.
- `npm run bump <type>`, which runs a versioned copy of the kit's bump script in `scripts/bump.mjs`, so a fresh clone can release without restoring the kit.
- A GitHub Actions workflow that runs lint, tests and the build on every push, on Ubuntu and Windows with Node 24 and 26.
- Settings loading from a per-user folder: `%APPDATA%\flex-patchbay` on Windows, `~/Library/Application Support/flex-patchbay` on macOS, `$XDG_CONFIG_HOME/flex-patchbay` or `~/.config/flex-patchbay` on Linux, or the folder `FLEX_PATCHBAY_HOME` names. Keys come from `.env` and options from `settings.json`. A missing file reads as empty settings, and a malformed one returns an error with the file, the line or key, and the fix.
