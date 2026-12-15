# Tasks

> The team's queue and its record. Versioned: a backlog entry carries the
> reasoning behind a decision not yet taken, and no other file holds it.
> Session state, the current objective and the task in flight, lives in
> `session.md`, per developer.
> Recovery: if lost, ask the agent to read recent git commits and reconstruct.

## Backlog

<!-- - [TODO] description -->

## Done

<!-- - [DONE] description -->

- [DONE] fix: `npm run dev:web` blank page, on 2026-12-15 (no version: vite.config.ts does not ship). The Vite proxy forwarded every path starting with `/api`, and the page's modules live in `src/web/api/`, so `/api/api.client.ts` reached the proxy and got 404. A `bypass` keeps any path ending in a JS or TS source extension with Vite; API routes never end in one. Checked in the browser pane against an isolated proxy on 4199 (`FLEX_PATCHBAY_PORT`): the three modules came from Vite with 200 and `/api/settings` and `/api/server` from the proxy with 200. No automated test covers vite.config.ts.

- [DONE] fix: automatic updates switch and compact settings pages, on 2026-12-15 (0.20.1). Cause: `status.update.tsx` disabled the Automatic updates switch whenever the update state was `unavailable` (an npm link checkout here, also checkout, npx and --foreground), with the reason only in the row above, so on the developer's machine it was always off. `buildUpdateView` now lists the switches to show (`switches`, which replaced the unused `canSwitch`) and the automatic one is left out when unavailable. The developer asked in the same cycle to show less at once: `components/ui/disclosure.tsx` is a native details/summary accordion (open state from first render, heading directly in the summary); Status folds Options under the Proxy header, which now holds `RestartControl`; Harnesses fold per harness (`isHarnessOpenAtStart`: a warning or destructive badge or a detail opens it); Providers fold per group (`isProviderGroupOpenAtStart`, `countReadyProviders`; Free opens when nothing is ready). Checked: 1030 tests, lint, build, the page on an isolated proxy at 4199 in EN dark desktop and PT-BR light 390px, Options opened with Enter. Fresh-context review: three findings fixed (heading inside a span in the summary, a separated why comment, an array rebuilt per call), five declined with reasons (provider rows already py-3, model kept in the harness summary, outdated-token opens as a warning, terminal restart note in Options, custom form as a muted panel). Not tried live: the switch on a real global install (view test only), and connect or key save inside the accordions (unchanged code).

- [DONE] feat: Retranca harness, on 2026-12-15 (0.20.0). Connect writes the proxy's access token into the Windows Credential Manager entry `retranca/flex-patchbay-token` (generic, UTF-8, local-machine persistence) that Retranca reads; Disconnect deletes it; the refresher rewrites an entry holding an old token and never creates an absent one; the card is hidden outside Windows (SPEC Q1 to Q4). `secret.credentials.ts` runs `powershell.exe` from System32 with `-EncodedCommand` and the secret on stdin, answering absent, match or differs, because `Entry.withTarget` in `@napi-rs/keyring` 2.1.2 wiped the target on construction (troubleshoot 2026-12-14). `harness.contract.ts` gains `storage: "file" | "credential"`; a proxy away from 127.0.0.1:4180 refuses Connect and Disconnect, so it never touches the token of the proxy there. Checked: 1025 tests, lint, the page on an isolated proxy at 4199 (EN and PT-BR), and live by the developer: Connect at 4180 wrote the entry and Retranca showed "Credencial guardada". Retranca's review send then got HTTP 400 for its "document" content block, which is Retranca's to change (its Epic 7c session was told). Fresh-context review: nothing blocking; two findings fixed.

