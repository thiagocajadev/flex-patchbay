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

- [DONE] fix: CI green on Windows, Linux and macOS, checked locally before every push, on 2026-11-28 (0.12.3). CI had failed since its first run, 3 tests on Linux and 2 on Windows. Linux: the Windows-only modules joined `System32` paths with the host's `path.join`; they now use `path.win32` (autostart, tray, file.write). Windows: running elevated did not reproduce it, but a temp folder with no inheritable entries did. A new file there keeps the token's default entries (SYSTEM, logon session) as explicit ones that `icacls /inheritance:r` leaves alone, so `restrictToOwner` now also removes SYSTEM, Administrators and the logon SID (`whoami /logonid`, optional), and a failed `whoami` is no longer cached. Regression tests: `windows.paths.test.ts` (node:path mocked to posix) and a no-inheritance vault test; both failed before the fix. `npm run check` mirrors CI, `.githooks/pre-push` runs it, `scripts/hooks.install.mjs` sets `core.hooksPath` through `prepare`, and macos-latest joined the matrix (10x minutes while private). The fresh-context review led to the cache fix; test-order coupling and the `core.hooksPath` overwrite were declined. Checked: `npm run check` (619 tests) non-elevated, the vault tests elevated in a no-inheritance temp folder, and a failing check blocking the hook. Not checked: a real GitHub run.

- [DONE] docs: a demo GIF and a provider-terms section in both READMEs, on 2026-11-28 (0.12.2). The developer recorded the proxy with OBS; four clips were cut with ffmpeg into one 50-second GIF (1200x814, 10 fps, 3.6 MB, nine English captions), typing sped up 4x and waits 1.5 to 2x, the OBS self-capture, a duplicate terminal clip and the `/` menu with an unrelated skill left out, and the access token blurred in both places on Harnesses. The GIF sits under the Mermaid diagram as `width="100%"` with no height. Mid-cycle, at the developer's request, a Provider terms section went in before Security: it says the project connects and tests harness and model pairings, that each provider's terms apply to the user, and that fallback is not a way around limits. Two drafted claims were dropped because providers.md does not support them (commercial-use limits, several accounts on one provider). The raw videos went to the Recycle Bin on the developer's word; the cut script and the MP4 stay in tmp/demo. Checked: paths, anchors, em dash and lexicon. Not checked: how GitHub renders the GIF, since the repository is private and nothing was pushed yet.

- [DONE] docs: documentation readability pass, on 2026-11-28 (0.12.1). The tone is the kit canon (writing-soul.md and lexicon/pt-BR.md), the guides stay in English. Reference material in the two READMEs, the four harness guides and `providers.md` moved into `<details>` under headings kept outside, so anchors still resolve; `providers.md` has one block per provider with the old heading slugs as `<a id>`. Both READMEs got one Mermaid diagram; npmjs.com keeps `<details>` but shows Mermaid as code (checked on the mermaid package page). The pt-BR README had drifted from the English one (no OpenCode, no account-quota row, a stale paid list, no embedding note), all fixed, with ASCII anchors on accented headings. "twelve" presets corrected to fifteen. A scratchpad script checked code blocks byte for byte, `<details>` balance, em dashes and every relative link and anchor. A fresh-context review led to two wording fixes ("another harness" restored, `OPENCODE_CONFIG` as an override); a link landing on a collapsed block was declined. Tests (615) and lint passed.

