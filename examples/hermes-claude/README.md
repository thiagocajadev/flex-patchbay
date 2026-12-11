# Hermes with Claude

This example sends every Hermes request for `claude-sonnet-5-5` down three entries, in order:

1. Claude Sonnet on Anthropic.
2. Claude Haiku, when Claude Sonnet fails or reaches its limit.
3. The free Nemotron 3.5 Super VL model on OpenRouter, when Anthropic is down altogether.

Anthropic is a paid provider, so `settings.json` opts in with `allowPaid` and caps it at 200 requests a day. Past the cap, the chain moves to OpenRouter.

## Set it up

1. Copy `settings.json` into your settings folder, or build the same route on the **Routes** screen. The [README](../../README.md#settings-folder) lists the folder for each system.
2. Start `npx flex-patchbay`. On **Providers**, save a key for Anthropic and one for OpenRouter.
3. On **Harnesses**, connect Hermes with the model `claude-sonnet-5-5`.
4. Run `hermes` as usual.

The [Hermes guide](../../docs/guides/hermes.md) describes what Connect writes and how to undo it.
