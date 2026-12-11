# Codex with Mistral

This example sends Codex requests for `mistral-large-4` down three entries, in order:

1. Mistral Large.
2. Mistral Small, when Mistral Large fails or reaches its limit.
3. The free Nemotron 3.5 Super VL model on NVIDIA NIM, when Mistral is down altogether.

The preset marks Mistral as paid, because the current Mistral docs offer no free API plan (see the [provider notes](../../docs/guides/providers.md#mistral-mistral-paid)). So `settings.json` opts in with `allowPaid` and caps it at 200 requests a day. Past the cap, the chain moves to NVIDIA NIM.

## Set it up

1. Copy `settings.json` into your settings folder, or build the same route on the **Routes** screen. The [README](../../README.md#settings-folder) lists the folder for each system.
2. Start `npx flex-patchbay`. On **Providers**, save a key for Mistral and one for NVIDIA NIM.
3. On **Harnesses**, connect Codex with the model `mistral-large-4`.
4. Run `codex --profile flex-patchbay`.

The [Codex guide](../../docs/guides/codex.md) describes what Connect writes and how to undo it.
