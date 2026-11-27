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

- [TODO] fix: the harness record (`harnesses` in the vault) is keyed by harness id, not by file, so a record left from one `HERMES_HOME` (or `CODEX_HOME`, `CLAUDE_CONFIG_DIR`) is applied to another file: Connect takes its stale previous values, and Disconnect restores them or removes containers it believes it created. Found on 2026-11-26, when a round trip in `tmp/` with a record from an earlier check removed the copy's whole `model` block (40 lines). The SPEC decides whether a record stores its file path and is ignored, or refused with a message, when the file differs

### Follow-ups from the model-names cycle (0.10.0)

- [TODO] feat: Ollama as a local, keyless free preset (developer, 2026-11-26; LM Studio later). Off until **Activate** on Providers; activating reads the installed models from `GET /v1/models` and saves them in settings, with an **Update models** button; an activated Ollama joins the end of the Any model list and the harness pickers, and a request to a provider with no key sends no `Authorization`. Today every provider needs a key variable (`provider.registry.ts`), so keyless readiness is the core change. The developer installs Ollama and a small coding model for the live check
- [TODO] fix: the upstream header timeout (120 s) is longer than a harness waits, so a free model that hangs never reaches the next provider: on 2026-11-26 `nvidia-nim/z-ai/glm-5.3-flash` sent no headers for about 90 s and Codex closed the connection first (two 499 rows on Status). The SPEC picks a shorter wait for the first byte
- [TODO] feat: quota-aware fallback and fuller free lists: a 429 from a provider whose free quota belongs to the account (OpenRouter's daily cap) rests the whole provider instead of one model; then Kimi K3.1 Pro and MiniMax M3.1 Flash join the NIM preset and the 11 OpenRouter `:free` models (all with tools, listed on 2026-11-26) join that preset, strongest first. Proposed as wave F3, not approved yet
- [TODO] feat: read each free provider's own model list when its key is saved or tested (OpenRouter `:free`, NIM), instead of keeping preset lists by hand; the order stays ours, since a list does not say which model is best
- [TODO] feat: an OpenCode card on Harnesses: Connect writes `providers.flex-patchbay` (`@opencode/ai/providers/openai-compatible`, `baseURL`, `apiKey`) and a `models` map from the offered models, kept up to date like Claude Code. OpenCode's own free models stay out: its docs say free-tier chat models require OpenCode itself
- [TODO] fix: live checks still owed by 0.10.0: the Z.ai model ids and tool calls, the three paid presets (`google-paid` through the OpenAI-compatible endpoint, `openai` with `max_completion_tokens` and `temperature`, `azure-openai`), the Hermes picker with a `:free` id, and whether Codex's `/model` reads `/v1/models`
- [TODO] feat: paid presets for DeepSeek, Moonshot (Kimi) and xAI, after reading their official pages; DeepSeek offers an Anthropic-compatible endpoint

## Done

<!-- - [DONE] description -->

- [DONE] feat: model names in the harness pickers, on 2026-11-26 (0.10.0). `/v1/models` and a new `GET /api/models` list routes, `auto` and every model of a free provider whose key resolves, as `<provider>/<model>` (`route.free.ts`, `proxy.models.ts`); `findRoute` takes an exact route, then a free model with the `*` chain behind it, then patterns. Claude Code Connect writes `modelPicker.options` rows with `behavesAs: "claude-sonnet-4-6"` (`harness.claude-picker.ts`), tracked as managed lists that record only the rows Connect offered (`HarnessRecord.lists`, `applyManagedLists`), after a fresh-context review found user rows lost from the third Connect on (B1-B4 fixed, B5 and B7 declined with reasons). New state `outdated-setup` for stale picker rows and pre-0.7.0 Codex profiles; per the developer during TEST, the proxy re-applies such files after every settings save and at start (`harness.refresh.ts`), and a saved free key joins the `*` chain (`route.autoadd.ts`). Also added during the cycle at the developer's request: Z.ai preset, paid presets `google-paid`, `openai` (label "OpenAI (ChatGPT)") and `azure-openai` with `max_completion_tokens`, Providers filters (Free, Paid, All), initials badges instead of trademarked logos, a scrolling Connect preview. Tests (559), lint:ci and build passed; live in `tmp/`: Claude Code 2.1.283 printed no catalog warning for rows with `behavesAs` and still warned for a name without one, a pre-0.7.0 Codex profile showed Out of date and Apply again fixed it, a new key and a route added by hand reached Claude Code by themselves; live on 4180 by the developer: a free model id was answered by that model, and OpenRouter rejoined the Any model list after its key was saved. Not checked live: Z.ai, the paid presets, the Hermes and Codex pickers.

- [DONE] fix: Hermes config.yaml byte for byte, and refusals on Status, on 2026-11-26. `yaml.edit.ts` (with `yaml.locate.ts`) edits the source text by node ranges and re-parses after each splice, falling back to the old whole-document emit only when a splice would not parse; every read records the value's exact source text (`PreviousValue.source`), which Disconnect writes back. Hermes Connect writes a named provider (`providers.flex-patchbay` with `api`, `api_key`, `name: Flex Patchbay`, selected by `model.provider: custom:flex-patchbay`), per the developer's Q1; a 0.9.1 file migrates through `applyManagedValues`. Status records body refusals (with the model the body names) and, per Q2, 401s on POST to the three conversation paths, never 403s. A fresh-context reviewer found two blocking bugs (an empty value written as `default:fast`, a comment after an existing `providers` entry removed on Disconnect) and five should-fix ones, all fixed with a test each. Tests (521), lint and build passed; live, the developer's 2,051-line CRLF `config.yaml` (a copy in `tmp/`) changed 2 lines and gained 5 on Connect, came back with the same SHA-256 on Disconnect, and Hermes 0.23.3 reached the proxy through the named provider. Not seen on screen: the picker section titled Flex Patchbay, which the Hermes source derives from `name`.

- [DONE] fix: Claude Code system messages, on 2026-11-26, found in the developer's live test. Claude Code 2.1.283 sends a `role: "system"` message inside `messages` from its second request on (captured: `[user, system]` next to a top-level `system`), which the Anthropic Messages reference allows, and the proxy refused it with "messages[1].role must be user or assistant" before routing. The canonical `Message` gained a `system` role with text parts; the Anthropic inbound accepts it (text only), and both upstream bodies send it in place (Anthropic `role: "system"`, OpenAI chat `system` message), leaving the top-level system unchanged between turns, per the developer's choice over folding it into the system prompt. The regression test failed with the old 400 first. Tests (497), lint and build passed; live, `claude -p` answered through the `nemotron` route from NVIDIA NIM's Nemotron 550B with status 200.

