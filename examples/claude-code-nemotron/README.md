# Claude Code with Nemotron

This example runs Claude Code on NVIDIA Nemotron at no cost. The route `*` catches every model name Claude Code asks for, including the smaller model it uses for background tasks. The route tries three entries in order:

1. Nemotron 3.5 Super VL on NVIDIA NIM, the strongest Nemotron for code that answers fastest.
2. The free copy of the same model on OpenRouter, when NIM fails or reaches its limit.
3. The small Nemotron 3.5 Lightning model on NIM, when both fail.

Lightning helps when Super VL is down. When NIM rejects your key, every NIM entry rests for 5 minutes, Lightning included.

Both providers are on the free tier. Read the [provider notes](../../docs/guides/providers.md) before you send private code: the NVIDIA trial terms allow NVIDIA to use what you send to improve its models.

## Set it up

1. Copy `settings.json` into your settings folder, or build the same route on the **Routes** screen. The [README](../../README.md#settings-folder) lists the folder for each system.
2. Start `npx flex-patchbay`. On **Providers**, save a key for NVIDIA NIM and one for OpenRouter.
3. On **Harnesses**, connect Claude Code. It needs no model, because the route catches them all.
4. Run `claude` as usual.

The [Claude Code guide](../../docs/guides/claude-code.md) describes what Connect writes and how to undo it.
