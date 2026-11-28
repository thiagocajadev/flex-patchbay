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
- [TODO] feat: put the approved logo into the settings page (header mark, favicon `assets/logo/favicon.ico`, Apple touch icon `flex-patchbay-180.png`) and the Windows tray icon (`flex-patchbay-16.png` and `-32.png`, or the `.ico`); `assets/logo/README.md` maps each file. The README banners already show it. On npmjs.com the banner's relative image and the demo GIF (`assets/demo/flex-patchbay-demo.gif`) will not resolve, since `assets/` is not in `package.json` `files`: settle it with the release item (a `repository` field, or `assets/logo` in `files` plus an absolute URL)
- [TODO] feat: an xAI upstream on the Responses API, since xAI marks Chat Completions deprecated and "strictly worse" (docs.x.ai, 2026-11-27); the preset uses Chat Completions until then

## Done

<!-- - [DONE] description -->

- [DONE] docs: a demo GIF and a provider-terms section in both READMEs, on 2026-11-28 (0.12.2). The developer recorded the proxy with OBS; four clips were cut with ffmpeg into one 50-second GIF (1200x814, 10 fps, 3.6 MB, nine English captions), typing sped up 4x and waits 1.5 to 2x, the OBS self-capture, a duplicate terminal clip and the `/` menu with an unrelated skill left out, and the access token blurred in both places on Harnesses. The GIF sits under the Mermaid diagram as `width="100%"` with no height. Mid-cycle, at the developer's request, a Provider terms section went in before Security: it says the project connects and tests harness and model pairings, that each provider's terms apply to the user, and that fallback is not a way around limits. Two drafted claims were dropped because providers.md does not support them (commercial-use limits, several accounts on one provider). The raw videos went to the Recycle Bin on the developer's word; the cut script and the MP4 stay in tmp/demo. Checked: paths, anchors, em dash and lexicon. Not checked: how GitHub renders the GIF, since the repository is private and nothing was pushed yet.

- [DONE] docs: documentation readability pass, on 2026-11-28 (0.12.1). The tone is the kit canon (writing-soul.md and lexicon/pt-BR.md), the guides stay in English. Reference material in the two READMEs, the four harness guides and `providers.md` moved into `<details>` under headings kept outside, so anchors still resolve; `providers.md` has one block per provider with the old heading slugs as `<a id>`. Both READMEs got one Mermaid diagram; npmjs.com keeps `<details>` but shows Mermaid as code (checked on the mermaid package page). The pt-BR README had drifted from the English one (no OpenCode, no account-quota row, a stale paid list, no embedding note), all fixed, with ASCII anchors on accented headings. "twelve" presets corrected to fifteen. A scratchpad script checked code blocks byte for byte, `<details>` balance, em dashes and every relative link and anchor. A fresh-context review led to two wording fixes ("another harness" restored, `OPENCODE_CONFIG` as an override); a link landing on a collapsed block was declined. Tests (615) and lint passed.

- [DONE] docs: the project logo, on 2026-11-27 (unreleased). The logo session explored directions with ChatGPT and the Codex CLI, and the developer picked a friendly robot that patches a coral cable from its head into a 2x2 patchbay of generic model jacks (diamond, hexagon, triangle, ring). The developer asked twice for real model logos (NVIDIA, Claude, GPT), and both times they were left out for trademark reasons. The final art is hand-written SVG in `assets/logo/`: the mark with light and dark outlines, the app icon on slate and white tiles, a simplified 16 to 48 px favicon drawing, PNGs, a multi-size `favicon.ico` and Inter lockups, rendered with headless Edge by scripts kept outside the repository. Both README banners show `flex-patchbay-512.png` above the title. Checked: the banner renders on light and dark backgrounds. Not done: the settings page and the tray icon (backlog item).

