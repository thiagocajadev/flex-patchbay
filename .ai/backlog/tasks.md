# Tasks

> The team's queue and its record. Versioned: a backlog entry carries the
> reasoning behind a decision not yet taken, and no other file holds it.
> Session state, the current objective and the task in flight, lives in
> `session.md`, per developer.
> Recovery: if lost, ask the agent to read recent git commits and reconstruct.

## Backlog

<!-- - [TODO] description -->

### Release

- [TODO] feat: publish the first release to npm as `flex-patchbay`, in this order and only on the developer's word (context.md, Decisions): the developer validates 0.7.0 locally; a private GitHub repository is created and pushed; `repository`, `homepage` and `bugs` go into `package.json`, so the README's relative links resolve on npmjs.com; the developer runs `npm login` and `npm publish`. The repository turns public only when the developer says so

### Follow-ups from Epic 7

- [TODO] feat: show a Codex profile written before 0.7.0, which lacks `web_search = "disabled"`, as needing **Apply again** on the Harnesses screen instead of "Connected". The fresh-context review raised it; Epic 7 documented the failure and its fix in `docs/guides/codex.md` instead, to keep the cycle to its SPEC

## Done

<!-- - [DONE] description -->

- [DONE] feat: Epic 7, Polish, on 2026-11-22. README in English and Portuguese, one guide per harness, provider notes with free-tier limits and data-use terms read on official pages, three example settings checked by a test, the MIT license, and a package that ships the docs and checks itself before `npm publish`. A live run with Codex 0.171.0 confirmed that a profile file sets `model_provider` and that `http_headers` carries the token, and found that Codex's default hosted `web_search` made every turn fail through the proxy; Connect now writes `web_search = "disabled"` (developer's choice over dropping the tool in the proxy). A fresh-context reviewer found two wrong doc claims (a button label, a Mistral statement) and seven smaller ones, all fixed; three were declined with reasons. Tests (408), lint and build passed, and the packed tarball installed, served the page and refused the proxy without a token. Publishing waits for the developer's local validation and a private repository.

- [DONE] feat: Epic 6, Hardening, on 2026-11-22. The proxy refuses other web pages (loopback Host, Origin and Sec-Fetch-Site checks, an access token that Connect writes into each harness); keys are shown as a four-character tail and encrypted at rest in `secrets.enc` under a master key in the system keychain, with an owner-only `.env` fallback; paid providers need `allowPaid` and any provider can carry a persisted daily cap; a failed chain names every entry; 120 s first-byte and idle timeouts move to the next entry; a cut Chat stream ends with usage and `[DONE]`; Codex keeps `response.completed` after reading `codex-rs`. Three fresh-context reviewers found a timeout that retried the same entry for another 120 s, concurrent Connects that erased a harness's originals, a plain vault orphaned when the keychain came back, a username-based ACL, and about 30 smaller defects, all fixed or answered before END. Tests (394), lint and build passed, and the guard, vault, paid form and harness screen were checked live in an isolated folder.
- [DONE] feat: Epic 5, Delivery, on 2026-11-21. `npx flex-patchbay` starts the proxy on `127.0.0.1:4180` with the three inbound protocols and `/v1/models`, and opens a settings page in English and Portuguese with the Providers, Routes, Harnesses and Status screens; the settings API answers in the BFF envelope, and Connect writes Claude Code, Codex and Hermes files with a backup and a precise Disconnect. Three fresh-context reviewers found two harness bugs that could lose the user's original config (a backup overwritten on every write, a damaged record read as empty) and about 30 smaller defects, all fixed or answered before END. Tests (336), lint and build passed, and every screen was checked in the browser.
