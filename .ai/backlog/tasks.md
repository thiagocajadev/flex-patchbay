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

### Follow-ups

- [TODO] fix: live checks still owed by 0.10.0: the three paid presets (`google-paid` through the OpenAI-compatible endpoint, `openai` with `max_completion_tokens` and `temperature`, `azure-openai`), the Hermes picker with a `:free` id, and whether Codex's `/model` reads `/v1/models`
- [TODO] fix: live checks owed by 0.12.0: NIM `moonshotai/kimi-k3.1-pro` and `minimaxai/minimax-m3.1-flash` with a tool call at agent size (their schemas list no `tool_choice` and refuse unknown fields, so a 400 is possible), OpenRouter's free list read after a key save, the paid `deepseek`, `moonshot` and `xai` presets (DeepSeek and Moonshot through `anthropic-version` 2026-10-21 on their Anthropic endpoints), and a real OpenCode reading the V2 provider (whether V2 still reads `OPENCODE_CONFIG`, and its config folder on Windows)
- [TODO] feat: put the approved logo into the settings page (header mark, favicon `assets/logo/favicon.ico`, Apple touch icon `flex-patchbay-180.png`) and the Windows tray icon (`flex-patchbay-16.png` and `-32.png`, or the `.ico`); `assets/logo/README.md` maps each file. The README banners already show it. On npmjs.com the banner's relative image will not resolve, since `assets/` is not in `package.json` `files`: settle it with the release item (a `repository` field, or `assets/logo` in `files` plus an absolute URL)
- [TODO] feat: an xAI upstream on the Responses API, since xAI marks Chat Completions deprecated and "strictly worse" (docs.x.ai, 2026-11-27); the preset uses Chat Completions until then

## Done

<!-- - [DONE] description -->

- [DONE] docs: documentation readability pass, on 2026-11-28 (0.12.1). The tone is the kit canon (writing-soul.md and lexicon/pt-BR.md), the guides stay in English. Reference material in the two READMEs, the four harness guides and `providers.md` moved into `<details>` under headings kept outside, so anchors still resolve; `providers.md` has one block per provider with the old heading slugs as `<a id>`. Both READMEs got one Mermaid diagram; npmjs.com keeps `<details>` but shows Mermaid as code (checked on the mermaid package page). The pt-BR README had drifted from the English one (no OpenCode, no account-quota row, a stale paid list, no embedding note), all fixed, with ASCII anchors on accented headings. "twelve" presets corrected to fifteen. A scratchpad script checked code blocks byte for byte, `<details>` balance, em dashes and every relative link and anchor. A fresh-context review led to two wording fixes ("another harness" restored, `OPENCODE_CONFIG` as an override); a link landing on a collapsed block was declined. Tests (615) and lint passed.

- [DONE] docs: the project logo, on 2026-11-27 (unreleased). The logo session explored directions with ChatGPT and the Codex CLI, and the developer picked a friendly robot that patches a coral cable from its head into a 2x2 patchbay of generic model jacks (diamond, hexagon, triangle, ring). The developer asked twice for real model logos (NVIDIA, Claude, GPT), and both times they were left out for trademark reasons. The final art is hand-written SVG in `assets/logo/`: the mark with light and dark outlines, the app icon on slate and white tiles, a simplified 16 to 48 px favicon drawing, PNGs, a multi-size `favicon.ico` and Inter lockups, rendered with headless Edge by scripts kept outside the repository. Both README banners show `flex-patchbay-512.png` above the title. Checked: the banner renders on light and dark backgrounds. Not done: the settings page and the tray icon (backlog item).

- [DONE] feat: backlog improvements in one release, on 2026-11-27 (0.12.0). Harness records are kept per file in the vault (`harness.memory.ts`, `harnessFiles`), a record from before belongs to the default file only, so two `HERMES_HOME` round trips restore each SHA-256. Ollama keeps only models whose `/api/show` capabilities include `completion` (`provider.detect.ts`). A 429 with no requests left until a reset more than 2 minutes away, or OpenRouter's `free-models-per-day`, rests the whole provider until the reset (`upstream.failure.ts`, `fallback.policy.ts`). OpenRouter's `:free` tool models are read from its `/models` on key save and Test (`provider.freelist.ts`, `provider.freesync.ts`); NIM gained Kimi K3.1 Pro and MiniMax M3.1 Flash; paid presets `deepseek` and `moonshot` (Anthropic endpoints) and `xai` (Chat Completions without `stop`). An OpenCode card writes a V2 `providers.flex-patchbay` with `jsonc-parser`, keeping comments (`harness.opencode.ts`, `harness.jsonc.ts`). A1 of the plan, escaping `/` in key paths, was dropped as unneeded. A fresh-context review found two blocking bugs (an empty list wiping OpenRouter's models, a per-day message too broad for other providers), both fixed with tests, plus a past reset; the re-add of a deleted free model is documented, the rest declined. Tests (615), lint and build passed; live on 4199 with a real Ollama, `/api/show` kept `qwen3.5`, and the OpenCode card and masked preview showed. Not checked live: everything in the 0.12.0 live-check item.

