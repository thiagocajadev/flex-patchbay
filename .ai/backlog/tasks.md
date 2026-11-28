# Tasks

> The team's queue and its record. Versioned: a backlog entry carries the
> reasoning behind a decision not yet taken, and no other file holds it.
> Session state, the current objective and the task in flight, lives in
> `session.md`, per developer.
> Recovery: if lost, ask the agent to read recent git commits and reconstruct.

## Backlog

<!-- - [TODO] description -->

- [TODO] fix: a provider out of credit reads as a rate limit or a refused request. SPEC approved 2026-11-28: OpenAI's 429 "You have no credits remaining" and Anthropic's 400 "Your credit balance is too low" (both seen on Status, 2026-11-28 19:33 UTC) remap to 402, a new failure class `billing` rests the whole provider 5 minutes and reads "no credit" on Status; Test on Providers keeps showing such a key as rejected; the OpenAI error `code` is unverified, so the rule also matches the message.
- [TODO] feat: Providers screen UX (developer, 2026-11-28). The Ollama note shows only when its row is expanded. The row separates the key from paid use: a "Enable paid use" control outside the accordion opens its own panel or dialog with the allow switch and the daily cap, and expanding the row shows only the key. Needs its SPEC.

## Done

<!-- - [DONE] description -->

- [DONE] feat: every ready provider's models in the harness pickers, marked free or paid, in the Any model order, on 2026-11-28 (0.14.0). `route.free.ts` became `route.provider.ts`: a provider's models are offered while it can answer, a paid one only with `allowPaid` (a saved key does not authorize spending, Epic 6), ordered by the `*` chain, then the registry; `route.resolve.ts` routes a picked paid model like a free one, then the Any model chain. `OfferedModelKind` gained `paid`; labels end in `free` or `paid`; Harnesses groups Paid models, ordered by the first model of each heading; the Model hint and the guides (claude-code, codex, hermes, opencode) and both READMEs follow. The model list stays the curated preset (no live `/models` read). A fresh-context review found nothing blocking: its comment finding was fixed, the `"*"` constant duplicate declined (a value import cycle). Checked: 637 tests, `lint:ci`, build; live on the developer's proxy, `/model` picked `openai/gpt-6.2-sol` and the request went to OpenAI first, which answered 429 for lack of credit, the next fix.

- [DONE] fix: the live checks owed by 0.10.0 and 0.12.0, on 2026-11-28, confirmed by the developer ("já testei, tá ok"): the paid presets (`google-paid`, `openai`, `azure-openai`, `deepseek`, `moonshot`, `xai`), the Hermes picker with a `:free` id, Codex `/model` and `/v1/models`, the NIM Kimi and MiniMax tool calls at agent size, the OpenRouter free list after a key save, and a real OpenCode on the V2 provider. The developer ran them; no result or failure was recorded here, and no code changed.

- [DONE] feat: the settings page About screen, logo and theme switch, and the README header, on 2026-11-28 (0.13.0). About sits at the menu's foot (`#/about`): the README sentence, the GitHub link, the version, and the logo animated (cable moved jack to jack, the plugged jack pulsing; still under reduced motion). The logo is one inline component (`src/web/logo/logo.mark.tsx`) colored by `--logo-*` tokens, so dark mode softens it with no pure white; the menu shows it above the name, "flex" in the logo blue, and its frame is cropped to the drawing so logo, name and icons share one left edge. A light/dark switch joined the header (localStorage, system until picked), and dark cards moved one step above the menu. `npm run logo:animated` renders the README's two animated SVGs from the same component. READMEs: npm downloads and CI badges, Author and Disclaimer sections, and the demo GIF in an English and a Portuguese cut (made in another session) in place of the English-only one. `package.json`: repository, homepage, bugs, author. The developer steered most of it mid-cycle (About simplified twice, logo, theme, version placement, README header). A fresh-context review led to four fixes; it predates the logo and theme work. Checked: `npm run check` (629 tests), the page at desktop and 375px in both themes and languages, the SVGs playing inside `<img>`. Released the same day: the 22 earlier commits rewritten to contato@thiagocaja.dev and force-pushed while private (backup in `tmp/`), CI green on six jobs, the repository made public with description, npm page as website and 16 topics, `npm publish` approved by the developer as a staged release, tag and GitHub release `v0.13.0`, secret scanning, push protection and Dependabot security updates turned on. Checked after release: npm `gitHead` and shasum match `main`, every README link on npmjs.com answers, the animated logo and both GIFs load on GitHub and npm, `npx flex-patchbay@latest --help` prints 0.13.0 from a clean folder. The downloads badge reads "too new" until npm counts the first days.

