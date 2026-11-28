# Tasks

> The team's queue and its record. Versioned: a backlog entry carries the
> reasoning behind a decision not yet taken, and no other file holds it.
> Session state, the current objective and the task in flight, lives in
> `session.md`, per developer.
> Recovery: if lost, ask the agent to read recent git commits and reconstruct.

## Backlog

<!-- - [TODO] description -->

- [TODO] feat: Providers screen UX (developer, 2026-11-28). The Ollama note shows only when its row is expanded. The row separates the key from paid use: a "Enable paid use" control outside the accordion opens its own panel or dialog with the allow switch and the daily cap, and expanding the row shows only the key. Needs its SPEC.

## Done

<!-- - [DONE] description -->

- [DONE] feat: an OpenAI Responses API upstream, on 2026-11-28 (0.15.0). The developer widened the "two upstream protocols" decision (context.md). New `upstream.responses.body.ts` (instructions, input entries in part order, function_call without id, function_call_output, input_image, tools with strict false, reasoning {effort, summary auto}, max_output_tokens, store false; no stop, temperature, top_p) and `upstream.responses.ts` (created, output_item added and done, output_text and reasoning_summary_text deltas, function_call_arguments deltas, completed, incomplete, failed and error with code → status, truncated stream). Wired through UpstreamProtocol, the fallback and check client maps, the keycheck path, settings.validate, the custom provider form and labels; the `openai` preset moved, Azure stayed. A fresh-context review found nothing blocking; its optional findings were applied, and it caught the docs claiming Claude Code would see the summary, which the Anthropic formatter drops for any non-Anthropic upstream. Checked: 657 tests, `lint:ci`, build; live on the developer's proxy, a streamed tool turn and the tool-result round trip answered by OpenAI, Status showing openai, Test passing. Not seen live: a reasoning summary, incomplete, failed. Docs corrected where they had become false (providers guide: OpenAI and xAI notes, custom endpoints).

- [DONE] fix: a provider out of credit read as a rate limit or a refused request, on 2026-11-28 (0.14.1). OpenAI's 429 "You have no credits remaining" and Anthropic's 400 "Your credit balance is too low", read from `/api/status` attempt details, now remap to 402 (`upstream.failure.ts`, by message or the `insufficient_quota` code), a new class `billing` rests the whole provider 5 minutes and reads "no credit" on Status; Test still calls such a key rejected (`REJECTED_KEY_CLASSES`). The fresh-context review caught "exceeded your current quota" as Gemini's rate-limit wording; it left the match, pinned by a test. Added mid-cycle on the developer's word: Status shows Recent requests first and scrolls the list in a 32rem box instead of Show more. Also mid-cycle, an OpenAI tools fix ("none", then no reasoning_effort) was refused live both ways, reverted, and queued as the Responses API feat. Checked: 642 tests, `lint:ci`, build; live, Anthropic read "no credit" and rested until 16:51, and Status showed the new order and scroll.

- [DONE] feat: every ready provider's models in the harness pickers, marked free or paid, in the Any model order, on 2026-11-28 (0.14.0). `route.free.ts` became `route.provider.ts`: a provider's models are offered while it can answer, a paid one only with `allowPaid` (a saved key does not authorize spending, Epic 6), ordered by the `*` chain, then the registry; `route.resolve.ts` routes a picked paid model like a free one, then the Any model chain. `OfferedModelKind` gained `paid`; labels end in `free` or `paid`; Harnesses groups Paid models, ordered by the first model of each heading; the Model hint and the guides (claude-code, codex, hermes, opencode) and both READMEs follow. The model list stays the curated preset (no live `/models` read). A fresh-context review found nothing blocking: its comment finding was fixed, the `"*"` constant duplicate declined (a value import cycle). Checked: 637 tests, `lint:ci`, build; live on the developer's proxy, `/model` picked `openai/gpt-6.2-sol` and the request went to OpenAI first, which answered 429 for lack of credit, the next fix.

