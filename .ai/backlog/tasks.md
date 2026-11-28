# Tasks

> The team's queue and its record. Versioned: a backlog entry carries the
> reasoning behind a decision not yet taken, and no other file holds it.
> Session state, the current objective and the task in flight, lives in
> `session.md`, per developer.
> Recovery: if lost, ask the agent to read recent git commits and reconstruct.

## Backlog

<!-- - [TODO] description -->

### Follow-ups

- [TODO] feat: the Windows tray icon from the logo (`assets/logo/flex-patchbay-16.png` and `-32.png`, or the `.ico`); `assets/logo/README.md` maps each file. The settings page already shows the logo and the favicon since 0.13.0; an Apple touch icon was left out, since the page runs on localhost
- [TODO] feat: an xAI upstream on the Responses API, since xAI marks Chat Completions deprecated and "strictly worse" (docs.x.ai, 2026-11-27); the preset uses Chat Completions until then

## Done

<!-- - [DONE] description -->

- [DONE] fix: the live checks owed by 0.10.0 and 0.12.0, on 2026-11-28, confirmed by the developer ("já testei, tá ok"): the paid presets (`google-paid`, `openai`, `azure-openai`, `deepseek`, `moonshot`, `xai`), the Hermes picker with a `:free` id, Codex `/model` and `/v1/models`, the NIM Kimi and MiniMax tool calls at agent size, the OpenRouter free list after a key save, and a real OpenCode on the V2 provider. The developer ran them; no result or failure was recorded here, and no code changed.

- [DONE] feat: the settings page About screen, logo and theme switch, and the README header, on 2026-11-28 (0.13.0). About sits at the menu's foot (`#/about`): the README sentence, the GitHub link, the version, and the logo animated (cable moved jack to jack, the plugged jack pulsing; still under reduced motion). The logo is one inline component (`src/web/logo/logo.mark.tsx`) colored by `--logo-*` tokens, so dark mode softens it with no pure white; the menu shows it above the name, "flex" in the logo blue, and its frame is cropped to the drawing so logo, name and icons share one left edge. A light/dark switch joined the header (localStorage, system until picked), and dark cards moved one step above the menu. `npm run logo:animated` renders the README's two animated SVGs from the same component. READMEs: npm downloads and CI badges, Author and Disclaimer sections, and the demo GIF in an English and a Portuguese cut (made in another session) in place of the English-only one. `package.json`: repository, homepage, bugs, author. The developer steered most of it mid-cycle (About simplified twice, logo, theme, version placement, README header). A fresh-context review led to four fixes; it predates the logo and theme work. Checked: `npm run check` (629 tests), the page at desktop and 375px in both themes and languages, the SVGs playing inside `<img>`. Released the same day: the 22 earlier commits rewritten to contato@thiagocaja.dev and force-pushed while private (backup in `tmp/`), CI green on six jobs, the repository made public with description, npm page as website and 16 topics, `npm publish` approved by the developer as a staged release, tag and GitHub release `v0.13.0`, secret scanning, push protection and Dependabot security updates turned on. Checked after release: npm `gitHead` and shasum match `main`, every README link on npmjs.com answers, the animated logo and both GIFs load on GitHub and npm, `npx flex-patchbay@latest --help` prints 0.13.0 from a clean folder. The downloads badge reads "too new" until npm counts the first days.

- [DONE] fix: a flaky CLI test on Linux, on 2026-11-28 (0.12.4). The first CI run of 0.12.3 passed 5 of 6 jobs; ubuntu-latest / Node 26 failed "starts the server in the foreground and prints its loopback address" with ENOTEMPTY when removing its folder, because the test called `child.kill()` (only SIGTERM on Linux) and removed the folder before the server exited. The test now awaits the `exit` event first. Not reproducible on Windows, where kill ends the process at once; the proof is the next CI run. Checked: `npm run check` (619 tests).

