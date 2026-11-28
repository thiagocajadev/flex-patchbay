# Tasks

> The team's queue and its record. Versioned: a backlog entry carries the
> reasoning behind a decision not yet taken, and no other file holds it.
> Session state, the current objective and the task in flight, lives in
> `session.md`, per developer.
> Recovery: if lost, ask the agent to read recent git commits and reconstruct.

## Backlog

<!-- - [TODO] description -->

### Release

- [TODO] feat: publish 0.13.0, the first npm release, on the developer's word at each step (context.md, Decisions). Left after the 0.13.0 commit: rewrite the 22 earlier commits from the personal email to contato@thiagocaja.dev while the repository is private (`git bundle` backup first), force-push with `--force-with-lease`, wait for CI green, turn the repository public with its About (description, npm page as website, topics), then the developer runs `npm login` and `npm publish`. Then check on GitHub and npmjs.com: both animated logo versions, the demo GIF, the badges (downloads and CI), and `npx flex-patchbay --help` in a clean folder. The README's `<img>` fallback points at jsDelivr, since npmjs.com may not show a relative SVG

### Follow-ups

- [TODO] fix: live checks still owed by 0.10.0: the three paid presets (`google-paid` through the OpenAI-compatible endpoint, `openai` with `max_completion_tokens` and `temperature`, `azure-openai`), the Hermes picker with a `:free` id, and whether Codex's `/model` reads `/v1/models`
- [TODO] fix: live checks owed by 0.12.0: NIM `moonshotai/kimi-k3.1-pro` and `minimaxai/minimax-m3.1-flash` with a tool call at agent size (their schemas list no `tool_choice` and refuse unknown fields, so a 400 is possible), OpenRouter's free list read after a key save, the paid `deepseek`, `moonshot` and `xai` presets (DeepSeek and Moonshot through `anthropic-version` 2026-10-21 on their Anthropic endpoints), and a real OpenCode reading the V2 provider (whether V2 still reads `OPENCODE_CONFIG`, and its config folder on Windows)
- [TODO] feat: the Windows tray icon from the logo (`assets/logo/flex-patchbay-16.png` and `-32.png`, or the `.ico`); `assets/logo/README.md` maps each file. The settings page already shows the logo and the favicon since 0.13.0; an Apple touch icon was left out, since the page runs on localhost
- [TODO] feat: an xAI upstream on the Responses API, since xAI marks Chat Completions deprecated and "strictly worse" (docs.x.ai, 2026-11-27); the preset uses Chat Completions until then

## Done

<!-- - [DONE] description -->

- [DONE] feat: the settings page About screen, logo and theme switch, and the README header, on 2026-11-28 (0.13.0). About sits at the menu's foot (`#/about`): the README sentence, the GitHub link, the version, and the logo animated (cable moved jack to jack, the plugged jack pulsing; still under reduced motion). The logo is one inline component (`src/web/logo/logo.mark.tsx`) colored by `--logo-*` tokens, so dark mode softens it with no pure white; the menu shows it above the name, "flex" in the logo blue, and its frame is cropped to the drawing so logo, name and icons share one left edge. A light/dark switch joined the header (localStorage, system until picked), and dark cards moved one step above the menu. `npm run logo:animated` renders the README's two animated SVGs from the same component. READMEs: npm downloads and CI badges, Author and Disclaimer sections, and the demo GIF in an English and a Portuguese cut (made in another session) in place of the English-only one. `package.json`: repository, homepage, bugs, author. The developer steered most of it mid-cycle (About simplified twice, logo, theme, version placement, README header). A fresh-context review led to four fixes; it predates the logo and theme work. Checked: `npm run check` (629 tests), the page at desktop and 375px in both themes and languages, the SVGs playing inside `<img>`. Not checked: GitHub and npmjs.com rendering, which needs the public repository.

- [DONE] fix: a flaky CLI test on Linux, on 2026-11-28 (0.12.4). The first CI run of 0.12.3 passed 5 of 6 jobs; ubuntu-latest / Node 26 failed "starts the server in the foreground and prints its loopback address" with ENOTEMPTY when removing its folder, because the test called `child.kill()` (only SIGTERM on Linux) and removed the folder before the server exited. The test now awaits the `exit` event first. Not reproducible on Windows, where kill ends the process at once; the proof is the next CI run. Checked: `npm run check` (619 tests).

- [DONE] fix: CI green on Windows, Linux and macOS, checked locally before every push, on 2026-11-28 (0.12.3). CI had failed since its first run, 3 tests on Linux and 2 on Windows. Linux: the Windows-only modules joined `System32` paths with the host's `path.join`; they now use `path.win32` (autostart, tray, file.write). Windows: running elevated did not reproduce it, but a temp folder with no inheritable entries did. A new file there keeps the token's default entries (SYSTEM, logon session) as explicit ones that `icacls /inheritance:r` leaves alone, so `restrictToOwner` now also removes SYSTEM, Administrators and the logon SID (`whoami /logonid`, optional), and a failed `whoami` is no longer cached. Regression tests: `windows.paths.test.ts` (node:path mocked to posix) and a no-inheritance vault test; both failed before the fix. `npm run check` mirrors CI, `.githooks/pre-push` runs it, `scripts/hooks.install.mjs` sets `core.hooksPath` through `prepare`, and macos-latest joined the matrix (10x minutes while private). The fresh-context review led to the cache fix; test-order coupling and the `core.hooksPath` overwrite were declined. Checked: `npm run check` (619 tests) non-elevated, the vault tests elevated in a no-inheritance temp folder, and a failing check blocking the hook. Not checked: a real GitHub run.

