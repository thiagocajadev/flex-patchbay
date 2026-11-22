# Claude Code with Nemotron

This example runs Claude Code on NVIDIA Nemotron at no cost. The route `*` catches every model name Claude Code asks for, including the smaller model it uses for background tasks. NVIDIA NIM answers first. When NIM fails or reaches its limit, the free copy of the same model on OpenRouter takes over. If both fail, the small Nemotron Bolt model on NIM answers. Bolt helps when the Ultra model is down; when NIM rejects your key, every NIM entry rests for 5 minutes, Bolt included.

Both providers are on the free tier. Read the [provider notes](../../docs/guides/providers.md) before you send private code: the NVIDIA trial terms allow NVIDIA to use what you send to improve its models.

## Set it up

1. Copy `settings.json` into your settings folder, or build the same route on the **Routes** screen. The [README](../../README.md#settings-folder) lists the folder for each system.
2. Start `npx flex-patchbay`. On **Providers**, save a key for NVIDIA NIM and one for OpenRouter.
3. On **Harnesses**, connect Claude Code. It needs no model, because the route catches them all.
4. Run `claude` as usual.

The [Claude Code guide](../../docs/guides/claude-code.md) describes what Connect writes and how to undo it.
