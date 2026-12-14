# flex-patchbay: an npm package that runs a local proxy and a settings page, connecting any agent harness to any model provider with fallback across free tiers

stack: declared in .ai/backlog/stack.md
pattern: Lite flavor in one package. `src/server/` holds the CLI, the proxy and the settings logic, compiled by `tsc` to `dist/server/`. `src/web/` is the Vite root of the settings page, built to `dist/web/`. Only `dist/` ships to npm.
entry: `src/server/cli.start.ts`, the `flex-patchbay` bin (`dist/server/cli.start.js` once built). It runs directly with `node src/server/cli.start.ts` in development.

## Vision

**Product:** an npm package that one command starts. It runs a light local web server, opens a settings page on localhost, and proxies requests from agent harnesses (Hermes, Claude Code, Codex and others) to model providers, moving to the next provider when one fails or reaches its limit. · **User:** any developer who runs agent harnesses and wants to combine harness and model freely, starting on free tiers. · **Problem:** when a model is unavailable or rate limited, each harness has to be reconfigured by hand, and only Hermes switches on its own today.

**MVP Scope:** the complete product, with no MVP cut (developer decision, 2026-11-21). Three inbound protocols: Anthropic Messages, OpenAI Chat Completions and OpenAI Responses. Three upstream protocols: OpenAI-compatible, OpenAI Responses (the `openai` preset, developer, 2026-11-28, since OpenAI's models refuse tools with reasoning on Chat Completions) and Anthropic Messages. Provider presets, ordered fallback chains, and a web page that sets keys in `.env`, providers, chains and the harness connection. · **Out of scope:** OAuth or subscription logins (ChatGPT, Copilot); more than one key or account per provider; remote or multi-user hosting; routing by cost, latency or quality; provider-native protocols other than the three upstream ones; response caching; telemetry.

## Commands

> Phase TEST runs these by name. Without them the agent rediscovers the build on every cycle.

test: `npm test` (Vitest, `src/**/*.test.ts`)
lint: `npm run lint` (Biome with auto-fix, then `tsc` typecheck of server and web). CI runs `npm run lint:ci`, the same checks without writing.
build: `npm run build` (`tsc` for the server, then `vite build` for the page)
release: `manual`. Solo development for now (developer, 2026-11-21): the bump runs locally and the release commit carries the version. See `versioning.md`, `VersionControl`.
bump: `npm run bump <type>`, which runs `scripts/bump.mjs`, a versioned copy of `.ai/kit/tooling/scripts/bump.mjs`, so a fresh clone bumps without `restore`.
publish: from CI, never from this machine (developer, 2026-12-13, so every version carries npm provenance the update verifier checks). On the developer's word, from a commit with CI green and a clean tree: push the release commit and its tag `v<version>`; `.github/workflows/release.yml` refuses a tag that differs from `package.json`, runs `npm run check` once and stages the version with `npm stage publish` through npm trusted publishing (OIDC, no stored token), which generates the provenance. The developer then approves the staged version with 2FA (`npm stage list`, then `npm stage approve <stage-id>`, or on npmjs.com), runs `npm run deprecate:old` once the new version is `latest`, which deprecates every older version with one range so npm offers only `latest` (developer, 2026-11-28), and publishes the GitHub release with the CHANGELOG section. `scripts/deprecate.mjs` refuses while `latest` is not the version in package.json. One-time setup on npmjs.com, package settings, Trusted publishing: GitHub Actions, repository `thiagocajadev/flex-patchbay`, workflow `release.yml`, no environment, allowed actions stage-only (leave `npm publish` and `npm dist-tag` off), so the workflow can never put a version on `latest` without the developer's approval. That setup was done on 2026-12-13, and the package's Settings page lists `thiagocajadev/flex-patchbay`, `release.yml`, permissions `npm stage publish`. npm marks a new connection "Pending validation" until its first publish. The first CI release was 0.19.0: pushing its tag ran `release.yml`, which staged the version with a provenance statement signed by GitHub Actions and logged to Sigstore. A staged version shows "Validating" under npmjs.com, Settings, Staged Packages, and Approve unlocks only once npm's automated review finishes. Approving there or with `npm stage approve` asks for the security key. The pre-push hook runs `npm run check`, which rebuilds `dist/`, so a proxy running this checkout through npm link picks up the pushed version at its next start.
eol: `lf`, declared by `.gitattributes` (`* text=auto eol=lf`) and `.editorconfig`. Every checkout is LF, `core.autocrlf` included, so code never normalizes CRLF. The same file keeps `.bat` and `.cmd` on CRLF.

## Decisions

- No MVP cut: the developer wants a complete project, so every harness protocol and both upstream protocols ship in the first release.
- Simple and easy to configure is the main requirement: one command starts the package, and the settings page replaces hand-edited files.
- Distribution is an npm package, run with one command.
- Keys the settings page saves are encrypted at rest (Epic 6, developer, 2026-11-21): a 32-byte key in the OS keychain (`@napi-rs/keyring`) opens `secrets.enc` (AES-256-GCM) in the settings folder, which also holds the access token and the harness record. A key is read from the process environment first, then the vault, then a `.env` a person edits by hand; saving a key through the page moves it out of `.env`. With no keychain (headless Linux), keys stay in `.env` and the rest in `secrets.json`, both readable by the owner alone (mode 0600, or an `icacls` owner-only ACL on Windows).
- Every key and secret the project handles is kept from leaking: a key never travels in a URL, an error, a log line or a settings API response, and an upstream error that echoes a key is redacted before it goes anywhere (developer, 2026-11-21). Each epic applies this rule to the code it builds.
- Providers are data, not code: a preset or a settings entry (base URL, key variable, model ids) adds one. Free tiers appear and disappear within months, as GitHub Models (retired 2026-07-30) and Cerebras (free tier replaced by a card-gated trial) showed.
- One key per provider: the project does not rotate keys or accounts to multiply a free quota.
- The settings page opens with a one-time code in its URL (developer, 2026-12-10, fix SPEC Q1), the one exception to "a key never travels in a URL": the code is not the token, works once, expires after 120 s, reaches only the loopback proxy, never enters a log, and the proxy's 303 takes it out of the address bar. The access token itself is never served over HTTP to a caller without a credential; the CLI reads it from the user's vault.
- Nothing leaves this machine before the developer validates it locally (developer, 2026-11-22): the GitHub repository is created private, turns public only on the developer's word, and `npm publish` waits for that same validation. The license is MIT. The repository turned public and 0.13.0 became the first npm release on 2026-11-28, both on the developer's word.
- `alishahryar1/free-claude-code` is the reference for the experience only. It is AGPL-3.0-only, and no code from it enters this repository.

## Tooling (optional)

Pre-made scripts live in `.ai/kit/tooling/`. Not wired by default.
Ask the agent: "set up husky hooks", "wire the bump script".
See `.ai/kit/tooling/README.md` for inventory.

## Partner

Thiago is the Founder/Dev. Say "Olá Thiago". Communication in chat in Portuguese (pt-BR); project artifacts in English.
