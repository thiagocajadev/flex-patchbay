# Tasks

> The team's queue and its record. Versioned: a backlog entry carries the
> reasoning behind a decision not yet taken, and no other file holds it.
> Session state, the current objective and the task in flight, lives in
> `session.md`, per developer.
> Recovery: if lost, ask the agent to read recent git commits and reconstruct.

## Backlog

<!-- - [TODO] description -->

### Epic 7: Polish

- [TODO] feat: write the README and one setup guide per harness (Claude Code, Codex, Hermes)
- [TODO] feat: run Codex against the proxy with `codex --profile flex-patchbay` and confirm the fact behind the Epic 5 connector that no page or source read settles: that a profile file may set `model_provider`. Epic 6 read in `codex-rs` that a custom provider without `env_key` sends no Authorization of its own and that `http_headers` is sent as is, which is how Connect passes the access token; the run confirms both
- [TODO] feat: ship example settings for the pairings Hermes + Claude, Claude Code + Nemotron and Codex + Mistral
- [TODO] feat: write the provider notes: free-tier limits with the date checked, and the data-use terms of each provider
- [TODO] docs: choose the license and set `license` in `package.json`. Epic 1 left the field out because the choice is the developer's
- [TODO] feat: publish the first release to npm as `flex-patchbay`

## Done

<!-- - [DONE] description -->

- [DONE] feat: Epic 6, Hardening, on 2026-11-22. The proxy refuses other web pages (loopback Host, Origin and Sec-Fetch-Site checks, an access token that Connect writes into each harness); keys are shown as a four-character tail and encrypted at rest in `secrets.enc` under a master key in the system keychain, with an owner-only `.env` fallback; paid providers need `allowPaid` and any provider can carry a persisted daily cap; a failed chain names every entry; 120 s first-byte and idle timeouts move to the next entry; a cut Chat stream ends with usage and `[DONE]`; Codex keeps `response.completed` after reading `codex-rs`. Three fresh-context reviewers found a timeout that retried the same entry for another 120 s, concurrent Connects that erased a harness's originals, a plain vault orphaned when the keychain came back, a username-based ACL, and about 30 smaller defects, all fixed or answered before END. Tests (394), lint and build passed, and the guard, vault, paid form and harness screen were checked live in an isolated folder.
- [DONE] feat: Epic 5, Delivery, on 2026-11-21. `npx flex-patchbay` starts the proxy on `127.0.0.1:4180` with the three inbound protocols and `/v1/models`, and opens a settings page in English and Portuguese with the Providers, Routes, Harnesses and Status screens; the settings API answers in the BFF envelope, and Connect writes Claude Code, Codex and Hermes files with a backup and a precise Disconnect. Three fresh-context reviewers found two harness bugs that could lose the user's original config (a backup overwritten on every write, a damaged record read as empty) and about 30 smaller defects, all fixed or answered before END. Tests (336), lint and build passed, and every screen was checked in the browser.
- [DONE] feat: Epic 4, Application, on 2026-11-21. The ordered fallback engine with a cooldown check before every attempt and a commit boundary at the first content byte; inbound Anthropic Messages, OpenAI Chat Completions and OpenAI Responses through the canonical model; native or estimated token counting; and the settings service over a replaceable `.env` key store. A fresh-context review found Anthropic block indexes that skipped 0, thinking signatures lost on Codex and Hermes routes to Anthropic, parallel Codex tool calls split into separate messages, and ten smaller defects, all fixed before END. Removing the old settings loaders moved to Epic 5, and the `max_tokens` terminal event for Codex moved to Epic 6. Tests (235), lint and build passed.
