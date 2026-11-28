# Tasks

> The team's queue and its record. Versioned: a backlog entry carries the
> reasoning behind a decision not yet taken, and no other file holds it.
> Session state, the current objective and the task in flight, lives in
> `session.md`, per developer.
> Recovery: if lost, ask the agent to read recent git commits and reconstruct.

## Backlog

<!-- - [TODO] description -->

- [TODO] feat: Providers screen UX (developer, 2026-11-28). The Ollama note shows only when its row is expanded. The row separates the key from paid use: a "Enable paid use" control outside the accordion opens its own panel or dialog with the allow switch and the daily cap, and expanding the row shows only the key. Needs its SPEC.
- [TODO] feat: an OpenAI Responses API upstream (`/v1/responses`), so agent turns reach OpenAI. Seen 2026-11-28: both preset models (`gpt-6.2-sol`, `gpt-6.2-astra`) refuse tools on Chat Completions with any reasoning_effort, with none sent, and with "none" (docs/wire-contracts.md, Request rules). Without it, an OpenAI pick in /model answers chat but every Claude Code tool turn falls down the Any model list. Widens the "two upstream protocols" decision in context.md, so it needs the developer's word and its SPEC. Tried and reverted: sending "none" or leaving the effort out.

## Done

<!-- - [DONE] description -->

- [DONE] fix: a provider out of credit read as a rate limit or a refused request, on 2026-11-28 (0.14.1). OpenAI's 429 "You have no credits remaining" and Anthropic's 400 "Your credit balance is too low", read from `/api/status` attempt details, now remap to 402 (`upstream.failure.ts`, by message or the `insufficient_quota` code), a new class `billing` rests the whole provider 5 minutes and reads "no credit" on Status; Test still calls such a key rejected (`REJECTED_KEY_CLASSES`). The fresh-context review caught "exceeded your current quota" as Gemini's rate-limit wording; it left the match, pinned by a test. Added mid-cycle on the developer's word: Status shows Recent requests first and scrolls the list in a 32rem box instead of Show more. Also mid-cycle, an OpenAI tools fix ("none", then no reasoning_effort) was refused live both ways, reverted, and queued as the Responses API feat. Checked: 642 tests, `lint:ci`, build; live, Anthropic read "no credit" and rested until 16:51, and Status showed the new order and scroll.

- [DONE] feat: every ready provider's models in the harness pickers, marked free or paid, in the Any model order, on 2026-11-28 (0.14.0). `route.free.ts` became `route.provider.ts`: a provider's models are offered while it can answer, a paid one only with `allowPaid` (a saved key does not authorize spending, Epic 6), ordered by the `*` chain, then the registry; `route.resolve.ts` routes a picked paid model like a free one, then the Any model chain. `OfferedModelKind` gained `paid`; labels end in `free` or `paid`; Harnesses groups Paid models, ordered by the first model of each heading; the Model hint and the guides (claude-code, codex, hermes, opencode) and both READMEs follow. The model list stays the curated preset (no live `/models` read). A fresh-context review found nothing blocking: its comment finding was fixed, the `"*"` constant duplicate declined (a value import cycle). Checked: 637 tests, `lint:ci`, build; live on the developer's proxy, `/model` picked `openai/gpt-6.2-sol` and the request went to OpenAI first, which answered 429 for lack of credit, the next fix.

- [DONE] fix: the live checks owed by 0.10.0 and 0.12.0, on 2026-11-28, confirmed by the developer ("já testei, tá ok"): the paid presets (`google-paid`, `openai`, `azure-openai`, `deepseek`, `moonshot`, `xai`), the Hermes picker with a `:free` id, Codex `/model` and `/v1/models`, the NIM Kimi and MiniMax tool calls at agent size, the OpenRouter free list after a key save, and a real OpenCode on the V2 provider. The developer ran them; no result or failure was recorded here, and no code changed.

