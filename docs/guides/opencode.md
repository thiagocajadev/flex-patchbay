# OpenCode

This guide connects OpenCode to flex-patchbay, so that OpenCode reaches your models through the proxy and the proxy sends each request down your fallback chain. It covers what Connect changes in OpenCode's config, how to undo it, and what each error means.

## Before you connect

1. Start flex-patchbay with `npx flex-patchbay`. The proxy starts in the background and the settings page opens in your browser.
2. On **Providers**, save a key for each provider your route uses.
3. On **Routes**, put your providers in order under **Any model** and save.

## Connect

On **Harnesses**, open the OpenCode card. **Model** is optional: pick a route name, `auto` or a provider model to make it OpenCode's default, or leave **Keep the harness's own choice**. Then click **Connect**.

Connect edits OpenCode's global config, `~/.config/opencode/opencode.jsonc` when that file exists, otherwise `~/.config/opencode/opencode.json`. `OPENCODE_CONFIG` names another file, which Connect edits instead.

It writes one provider in OpenCode's V2 format and, when you picked a model, the default model.

- `models` holds every model the proxy offers: each route name, `auto` when the **Any model** list exists, and each provider model as `<provider>/<model>`, free or paid. `/models` in OpenCode lists them under Flex Patchbay.
- Each model says it calls tools, since OpenCode starts a model it does not know with tools off.
- Comments, key order and spacing elsewhere in the file stay as they were.
- The proxy keeps the `models` list up to date by itself when you save keys, providers or routes.

<details>
<summary>The provider as Connect writes it</summary>

```json
{
  "model": "flex-patchbay/auto",
  "providers": {
    "flex-patchbay": {
      "name": "Flex Patchbay",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": { "baseURL": "http://127.0.0.1:4180/v1", "apiKey": "<access token>" },
      "models": {
        "auto": { "modelID": "auto", "name": "auto", "capabilities": { "tools": true } }
      }
    }
  }
}
```

</details>

OpenCode's own free models stay out of the proxy: OpenCode says they work only inside OpenCode.

## Disconnect

Click **Disconnect** on the same card, then click again to confirm.

- The `flex-patchbay` provider goes away, and `model` goes back to the value it had before.
- A file Connect created is removed.
- A value you edited by hand after Connect is yours, so Disconnect leaves it alone.

## When something fails

<details>
<summary>Each error, its cause and the fix</summary>

| What you see | Cause | Fix |
| :-- | :-- | :-- |
| "the file is not valid JSON or JSONC" | The config does not parse | Fix the file by hand, then click **Connect** |
| "its providers key ... is not an object" | `providers` or `providers.flex-patchbay` holds something else | Fix the file by hand, then click **Connect** |
| The card shows **Out of date** | The routes or keys changed outside the settings page and the proxy has not restarted since | Click **Apply again**, or restart the proxy |
| 401, "the access token is missing or wrong" | The token in the config is not the proxy's current one | Click **Apply again** |
| 429, `ROUTE_COOLING_DOWN` | Every entry failed recently and is resting | Wait for the time in `retry-after`, or add another provider to the chain |

</details>

Not checked yet with a running OpenCode: whether OpenCode V2 still reads `OPENCODE_CONFIG`, and the config folder on Windows, which the docs give only as `~/.config/opencode`.

Back to the [README](../../README.md).
