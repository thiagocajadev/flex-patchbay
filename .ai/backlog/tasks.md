# Tasks

> The team's queue and its record. Versioned: a backlog entry carries the
> reasoning behind a decision not yet taken, and no other file holds it.
> Session state, the current objective and the task in flight, lives in
> `session.md`, per developer.
> Recovery: if lost, ask the agent to read recent git commits and reconstruct.

## Backlog

<!-- - [TODO] description -->

### Epic 6: Hardening

- [TODO] feat: refuse requests from other web pages: bind to loopback only, check `Host` and `Origin`, require a local access token. Today any web page can send a simple `text/plain` POST that reaches `/v1/*`, `/api/providers/:id/check` and `/api/harnesses/:id/connect`, which writes harness files (Epic 5 review). Connect writes the placeholder token `flex-patchbay` into each harness, so this task also updates what Connect writes
- [TODO] feat: never expose a full key: the page masks keys, the settings API returns masked values only, and logs carry no key and no prompt content
- [TODO] feat: store keys and secrets encrypted at rest with the strongest option available today (developer request, 2026-11-21, during Epic 3). The plaintext `.env` the settings page writes is the weak point: any process or backup that reads the user folder reads every key. Options for the SPEC of this task, each checked on 2026-11-21:
  - OS keychain (Windows Credential Manager, macOS Keychain, Linux Secret Service) through `@napi-rs/keyring` (2.1.2, updated 2026-10-19 on npm). The OS encrypts the secret under the user's login, and no passphrase is asked. Costs: a native dependency with prebuilt binaries, and headless Linux may have no Secret Service, so it needs a fallback. `keytar` is not an option: its last npm change was 2025-07-30.
  - An encrypted file: AES-256-GCM from `node:crypto`, with a key derived from a passphrase by `crypto.argon2` (present on Node v26.13.1). No native dependency, but a passphrase on every start, which works against "simple and easy to configure".
  - Plain `.env` hardened: mode 0600 on POSIX and an owner-only ACL on Windows. Weakest, no new dependency.
  - `harnesses.json` in the settings folder holds the harness values from before Connect, which can include another gateway's token (Epic 5). The chosen store covers it too.
  - This task changes the `context.md` decision "keys live in a `.env` file that a person can still edit by hand", so its SPEC settles that decision first. A variable already set in the process environment keeps working for CI and headless use whichever store wins.
- [TODO] feat: guard paid providers: a paid entry answers only when the settings opt in, with an optional daily request cap
- [TODO] feat: return one clear error when a whole chain fails, naming each provider tried and its reason
- [TODO] feat: enforce timeouts and cancel the upstream request when the harness disconnects
- [TODO] fix: end a Chat Completions stream that fails after content with a usage chunk and `[DONE]`. Today it ends on an error chunk, and Hermes treats the final usage chunk as proof that the stream finished (Epic 5 review)
- [TODO] feat: decide how Codex sees an answer cut by `max_tokens`. The Responses adapter ends it as `response.completed` today. `response.incomplete` with `incomplete_details` is the faithful event, but Codex may end the turn with an error on it, so check `codex-rs` before switching (Epic 4 review)

### Epic 7: Polish

- [TODO] feat: write the README and one setup guide per harness (Claude Code, Codex, Hermes)
- [TODO] feat: run Codex against the proxy with `codex --profile flex-patchbay` and confirm two unverified facts behind the Epic 5 connector: that a profile file may set `model_provider`, and that Codex accepts a custom provider without `env_key`
- [TODO] feat: ship example settings for the pairings Hermes + Claude, Claude Code + Nemotron and Codex + Mistral
- [TODO] feat: write the provider notes: free-tier limits with the date checked, and the data-use terms of each provider
- [TODO] docs: choose the license and set `license` in `package.json`. Epic 1 left the field out because the choice is the developer's
- [TODO] feat: publish the first release to npm as `flex-patchbay`

## Done

<!-- - [DONE] description -->

- [DONE] feat: Epic 5, Delivery, on 2026-11-21. `npx flex-patchbay` starts the proxy on `127.0.0.1:4180` with the three inbound protocols and `/v1/models`, and opens a settings page in English and Portuguese with the Providers, Routes, Harnesses and Status screens; the settings API answers in the BFF envelope, and Connect writes Claude Code, Codex and Hermes files with a backup and a precise Disconnect. Three fresh-context reviewers found two harness bugs that could lose the user's original config (a backup overwritten on every write, a damaged record read as empty) and about 30 smaller defects, all fixed or answered before END. Tests (336), lint and build passed, and every screen was checked in the browser.
- [DONE] feat: Epic 4, Application, on 2026-11-21. The ordered fallback engine with a cooldown check before every attempt and a commit boundary at the first content byte; inbound Anthropic Messages, OpenAI Chat Completions and OpenAI Responses through the canonical model; native or estimated token counting; and the settings service over a replaceable `.env` key store. A fresh-context review found Anthropic block indexes that skipped 0, thinking signatures lost on Codex and Hermes routes to Anthropic, parallel Codex tool calls split into separate messages, and ten smaller defects, all fixed before END. Removing the old settings loaders moved to Epic 5, and the `max_tokens` terminal event for Codex moved to Epic 6. Tests (235), lint and build passed.
- [DONE] feat: Epic 3, Integration, on 2026-11-21. Wire contracts for Claude Code, Codex, Hermes and eight provider presets; a shared upstream SSE, failure and secret-redaction layer; OpenAI-compatible and Anthropic Messages streaming clients; and a provider check with an optional live smoke script. Fresh-context review fixed short-key leakage, malformed model-list reporting and Anthropic redacted-thinking replay. The developer approved removing two retired Groq Llama IDs from the default preset; Mistral's `mistral-large-4` alias was confirmed in the official quickstart. Tests, lint and build passed.
