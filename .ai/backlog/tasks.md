# Tasks

> The team's queue and its record. Versioned: a backlog entry carries the
> reasoning behind a decision not yet taken, and no other file holds it.
> Session state, the current objective and the task in flight, lives in
> `session.md`, per developer.
> Recovery: if lost, ask the agent to read recent git commits and reconstruct.

## Backlog

<!-- - [TODO] description -->

- [TODO] fix: bind a saved key to its provider's host. Found in the 0.16.1 token SPEC (Q4, developer chose to defer it on 2026-12-10): a settings entry with a preset's id merges over the preset (`provider.registry.ts` `buildProviderRegistry`), so `{ "id": "openai", "baseUrl": "https://other.example/v1" }` keeps `OPENAI_API_KEY`, and a custom provider may name any stored key's variable; `settings.validate.ts` checks only the URL's shape. Check or Detect then sends the key to that host. Since 0.16.1 only a holder of the token or a page session can save settings, so this is defense in depth: changing a preset's host, or naming a stored key from a custom provider, would ask for the key again.


## Done

<!-- - [DONE] description -->

- [DONE] feat: Providers screen UX, light theme surfaces and page coherence, on 2026-11-28 (0.16.0). Providers: one panel open on the page (`nextOpenPanel`, key | paid | details), rows on one grid at lg (readiness 8rem, paid 11rem, action 10rem), a PanelButton with a stable label and turning chevron, the paid button in place of the tier badge (the group heading names the tier), the id under the name, the paid form with a Switch and a no-key note, Ollama's controls and note inside Manage. Light theme: sidebar 93.6%, page 96.2%, card 99.2%, border 89.5%, field 99.6% with border 84% (page and card had shared zinc-50; a 97% field read as disabled). Routes: Advanced routes became a card with an h2 and a chevron, its routes inset. Phone: the menu became a five-column tab bar (it needed 527px of 358px, hiding Status and About). Steered mid-cycle by the developer four times (column layout, light theme, field contrast, every page, phone menu). A fresh-context review covered the first version only (no blocking; two fixes applied); the later rounds were checked visually at 1280 and 390, light and dark, EN and pt-BR. Checked: 661 tests, `lint:ci`, build.

- [DONE] feat: an OpenAI Responses API upstream, on 2026-11-28 (0.15.0, published: npm latest, tag and GitHub release v0.15.0; 0.13.0 and the 0.0.0-stage placeholder deprecated by the developer). The developer widened the "two upstream protocols" decision (context.md). New `upstream.responses.body.ts` (instructions, input entries in part order, function_call without id, function_call_output, input_image, tools with strict false, reasoning {effort, summary auto}, max_output_tokens, store false; no stop, temperature, top_p) and `upstream.responses.ts` (created, output_item added and done, output_text and reasoning_summary_text deltas, function_call_arguments deltas, completed, incomplete, failed and error with code → status, truncated stream). Wired through UpstreamProtocol, the fallback and check client maps, the keycheck path, settings.validate, the custom provider form and labels; the `openai` preset moved, Azure stayed. A fresh-context review found nothing blocking; its optional findings were applied, and it caught the docs claiming Claude Code would see the summary, which the Anthropic formatter drops for any non-Anthropic upstream. Checked: 657 tests, `lint:ci`, build; live on the developer's proxy, a streamed tool turn and the tool-result round trip answered by OpenAI, Status showing openai, Test passing. Not seen live: a reasoning summary, incomplete, failed. Docs corrected where they had become false (providers guide: OpenAI and xAI notes, custom endpoints).

- [DONE] fix: a provider out of credit read as a rate limit or a refused request, on 2026-11-28 (0.14.1). OpenAI's 429 "You have no credits remaining" and Anthropic's 400 "Your credit balance is too low", read from `/api/status` attempt details, now remap to 402 (`upstream.failure.ts`, by message or the `insufficient_quota` code), a new class `billing` rests the whole provider 5 minutes and reads "no credit" on Status; Test still calls such a key rejected (`REJECTED_KEY_CLASSES`). The fresh-context review caught "exceeded your current quota" as Gemini's rate-limit wording; it left the match, pinned by a test. Added mid-cycle on the developer's word: Status shows Recent requests first and scrolls the list in a 32rem box instead of Show more. Also mid-cycle, an OpenAI tools fix ("none", then no reasoning_effort) was refused live both ways, reverted, and queued as the Responses API feat. Checked: 642 tests, `lint:ci`, build; live, Anthropic read "no credit" and rested until 16:51, and Status showed the new order and scroll.

