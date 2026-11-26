# Troubleshooting & RCA Logs

> Persistent repository for failure records, Root Cause Analysis (RCA), and technical debt.
> Loaded during `fix:` cycles to prevent regression.

## Failure Records (RCA)

- [date] [topic]: [what failed, why, and the "gotcha" to avoid]. Pinned by: [test file and test name]
- 2026-11-25 Provider key Test: the NVIDIA NIM Test said "The provider could not be reached" after 20 s while the network answered in 0.37 s. NIM used a "chat" check that ran a 1-token completion on its first configured model (a 550B model, slow on the free queue), and `reportFailure` read any timeout as `unreachable`. Gotchas: NVIDIA's `/models` is public, so a list alone does not prove a key; NVIDIA checks the model before the key (an unknown model gets 404 even without a key), and the key before the body for a listed model. A key check that trusts a body error must compare it with the same request sent without the key. Pinned by: `src/server/provider.check.test.ts`, "checks an NVIDIA key without running a model, marking the models from its list", "rejects a wrong NVIDIA key although its model list is public", "does not call a key good when the provider refuses an empty body before reading the key", "says the provider took too long when the check runs out of time".

- 2026-11-25 Hermes live check from the agent: `hermes chat -q ... --oneshot` run through the agent's Bash tool failed inside Hermes 0.23.3 with "Gateway inaccessible: windows_breakaway_unavailable (WinError 5: Acesso negado)" and sent nothing to the proxy. Hermes starts a gateway process that breaks away from its parent's Windows job object, which the agent's shell does not allow. The same command typed into a Terminal-panel tab reached the proxy. Gotcha: run Hermes live checks in a Terminal-panel tab, with `HERMES_HOME` set in that command. Pinned by: none (environment, not code).

- 2026-11-26 Live check against the developer's settings folder: to check that a proxy with no pid is refused, the agent ran a 0.7.9 copy of the launcher with the default folder, expecting the developer's hand-started 0.8.0 on 4180. Nothing answered on 4180, so the launcher started a real background service in `%APPDATA%\flex-patchbay`. It was stopped at once and its `proxy.log` deleted; `settings.json` and `secrets.enc` kept their dates. Gotcha: a live check of the launcher sets `FLEX_PATCHBAY_HOME` to a scratch folder and uses a free port, and checks first that the proxy it expects answers. Pinned by: none (process).

- 2026-11-26 Claude Code system messages: Claude Code 2.1.283 through the proxy answered "API Error: 400 messages[1].role must be user or assistant". From its second request it sends `{ role: "system", content: [text] }` inside `messages`, and `parseMessage` (`inbound.anthropic.content.ts`) accepted only user and assistant. Gotchas: the canonical `Message` union also lacked the role, and both upstream `mapMessage` functions treated anything not `assistant` as `user`, which TypeScript did not flag because a text part is also a user part, so allowing the role at the inbound alone would have sent the system text as a user turn; a refusal before routing does not show on the Status screen, so a capture server was needed to see the request. Pinned by: `src/server/inbound.anthropic.test.ts`, "keeps a system message Claude Code sends inside messages, in place" and "refuses a system message that carries anything but text, and an unknown role"; `src/server/upstream.anthropic.body.test.ts`, "sends a mid-conversation system message to Anthropic in place, leaving the top-level system alone"; `src/server/upstream.openai.test.ts`, "sends a mid-conversation system message as a system chat message in place".

## Technical Debt & Risks

- [topic]: [known limitation or fragile area]
