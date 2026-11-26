# Troubleshooting & RCA Logs

> Persistent repository for failure records, Root Cause Analysis (RCA), and technical debt.
> Loaded during `fix:` cycles to prevent regression.

## Failure Records (RCA)

- [date] [topic]: [what failed, why, and the "gotcha" to avoid]. Pinned by: [test file and test name]
- 2026-11-25 Provider key Test: the NVIDIA NIM Test said "The provider could not be reached" after 20 s while the network answered in 0.37 s. NIM used a "chat" check that ran a 1-token completion on its first configured model (a 550B model, slow on the free queue), and `reportFailure` read any timeout as `unreachable`. Gotchas: NVIDIA's `/models` is public, so a list alone does not prove a key; NVIDIA checks the model before the key (an unknown model gets 404 even without a key), and the key before the body for a listed model. A key check that trusts a body error must compare it with the same request sent without the key. Pinned by: `src/server/provider.check.test.ts`, "checks an NVIDIA key without running a model, marking the models from its list", "rejects a wrong NVIDIA key although its model list is public", "does not call a key good when the provider refuses an empty body before reading the key", "says the provider took too long when the check runs out of time".

- 2026-11-25 Hermes live check from the agent: `hermes chat -q ... --oneshot` run through the agent's Bash tool failed inside Hermes 0.23.3 with "Gateway inaccessible: windows_breakaway_unavailable (WinError 5: Acesso negado)" and sent nothing to the proxy. Hermes starts a gateway process that breaks away from its parent's Windows job object, which the agent's shell does not allow. The same command typed into a Terminal-panel tab reached the proxy. Gotcha: run Hermes live checks in a Terminal-panel tab, with `HERMES_HOME` set in that command. Pinned by: none (environment, not code).

## Technical Debt & Risks

- [topic]: [known limitation or fragile area]
