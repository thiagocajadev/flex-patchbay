# flex-patchbay: an npm package that runs a local proxy and a settings page, connecting any agent harness to any model provider with fallback across free tiers

stack: declared in .ai/backlog/stack.md
pattern: [architecture pattern]
entry: [main entry point file]

## Vision

**Product:** an npm package that one command starts. It runs a light local web server, opens a settings page on localhost, and proxies requests from agent harnesses (Hermes, Claude Code, Codex and others) to model providers, moving to the next provider when one fails or reaches its limit. · **User:** any developer who runs agent harnesses and wants to combine harness and model freely, starting on free tiers. · **Problem:** when a model is unavailable or rate limited, each harness has to be reconfigured by hand, and only Hermes switches on its own today.

**MVP Scope:** the complete product, with no MVP cut (developer decision, 2026-11-21). Three inbound protocols: Anthropic Messages, OpenAI Chat Completions and OpenAI Responses. Two upstream protocols: OpenAI-compatible and Anthropic Messages. Provider presets, ordered fallback chains, and a web page that sets keys in `.env`, providers, chains and the harness connection. · **Out of scope:** OAuth or subscription logins (ChatGPT, Copilot); more than one key or account per provider; remote or multi-user hosting; routing by cost, latency or quality; provider-native protocols other than the two upstream ones; response caching; telemetry.

## Commands

> Phase TEST runs these by name. Without them the agent rediscovers the build on every cycle.

test: [command that runs the full suite]
lint: [command that lints and auto-fixes]
build: [command that produces the artifact, or `none`]
release: `manual`. Solo development for now (developer, 2026-11-21): the bump runs locally and the release commit carries the version. See `versioning.md`, `VersionControl`.
bump: `node .ai/kit/tooling/scripts/bump.mjs <type>`. It writes the version to the `package.json` that Epic 1 creates, and Epic 1 wires it as `npm run bump <type>`.
eol: `lf`, declared by `.gitattributes` (`* text=auto eol=lf`) and `.editorconfig`. Every checkout is LF, `core.autocrlf` included, so code never normalizes CRLF. The same file keeps `.bat` and `.cmd` on CRLF.

## Decisions

- No MVP cut: the developer wants a complete project, so every harness protocol and both upstream protocols ship in the first release.
- Simple and easy to configure is the main requirement: one command starts the package, and the settings page replaces hand-edited files.
- Distribution is an npm package, run with one command.
- Keys live in a `.env` file that the settings page writes and a person can still edit by hand.
- Providers are data, not code: a preset or a settings entry (base URL, key variable, model ids) adds one. Free tiers appear and disappear within months, as GitHub Models (retired 2026-07-30) and Cerebras (free tier replaced by a card-gated trial) showed.
- One key per provider: the project does not rotate keys or accounts to multiply a free quota.
- `alishahryar1/free-claude-code` is the reference for the experience only. It is AGPL-3.0-only, and no code from it enters this repository.

## Tooling (optional)

Pre-made scripts live in `.ai/kit/tooling/`. Not wired by default.
Ask the agent: "set up husky hooks", "wire the bump script".
See `.ai/kit/tooling/README.md` for inventory.

## Partner

Thiago is the Founder/Dev. Say "Olá Thiago". Communication in chat in Portuguese (pt-BR); project artifacts in English.
