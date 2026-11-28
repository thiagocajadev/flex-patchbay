# Claude Code

This guide connects Claude Code to flex-patchbay, so that Claude Code talks to the proxy instead of to Anthropic and the proxy sends each request down your fallback chain. It covers what Connect changes in Claude Code's settings, how to undo it, and what each error means.

Anthropic does not support Claude Code on other models through a gateway. Pairing it with a model outside Anthropic works through the proxy, at your own risk.

## Before you connect

1. Start flex-patchbay with `npx flex-patchbay`. The proxy starts in the background and the settings page opens in your browser.
2. On **Providers**, save a key for each provider your route uses.
3. On **Routes**, put your providers in order under **Any model** and save.
   - Claude Code picks its own names, a main model and a smaller one for background tasks, and that list answers every one of them.
   - A `claude-*` route under **Advanced routes** works too.

The [Claude Code with Nemotron example](../../examples/claude-code-nemotron/README.md) is a ready route for this.

## Connect

On **Harnesses**, open the Claude Code card. **Model** is optional: leave **Keep the harness's own choice** to let Claude Code ask for its usual models, or pick a route name to make it ask for that one. Then click **Connect**.

Connect writes these keys into the `env` block of Claude Code's user settings:

| Key | Value |
| :-- | :-- |
| `ANTHROPIC_BASE_URL` | The proxy address, for example `http://127.0.0.1:4180`. Claude Code appends `/v1/messages` itself |
| `ANTHROPIC_AUTH_TOKEN` | The proxy's access token, which proves the request comes from your harness |
| `ANTHROPIC_MODEL` | The route name you picked, only when you picked one |

The file is `~/.claude/settings.json`, or `settings.json` inside the folder that `CLAUDE_CONFIG_DIR` names. Before its first change, Connect copies the file to `settings.json.flex-patchbay.bak` beside it. Every other key in the file stays as it was.

Then run `claude` as usual. The **Status** screen lists each request and the provider that answered it.

### The models in `/model`

Connect also adds one row per model the proxy offers to `modelPicker.options`, so the proxy's models show in `/model`:

- each route name;
- `auto`, when the **Any model** list exists;
- each model of a provider that can answer, named `<provider>/<model>`, for example `zai/glm-4.5-flash`: a free provider whose key is saved, an activated local provider such as Ollama, or a paid provider whose key is saved and that you allowed on **Providers**.

Provider models follow the order of the **Any model** list, so you choose whether paid models come first or last. The providers outside that list come after it. Each label ends in `free` or `paid`, such as `gpt-6.2-sol · OpenAI (ChatGPT) · paid`, and a paid model's description says it bills your key.

Each row carries `behavesAs: "claude-sonnet-4-6"`. Claude Code then treats the name like a model it knows, lists it in `/model`, and stops printing that the name "isn't described by this version's model catalog".

- Rows need Claude Code 2.1.257 or later; an older version ignores them.
- Rows you wrote yourself stay first, and a row of yours with the same model wins over Connect's.
- Claude Code reads `modelPicker` only from your user settings, which is the file Connect writes.
- When you save a key, a provider or a route on the settings page, and each time the proxy starts, the proxy rewrites these rows by itself. Restart Claude Code to see them in `/model`. The proxy rewrites only a file that already points to this proxy with its access token.

<details>
<summary>A <code>modelPicker</code> row as Connect writes it</summary>

```json
"modelPicker": {
  "options": [
    {
      "model": "nemotron",
      "label": "nemotron",
      "description": "Route: nvidia-nim → openrouter",
      "behavesAs": "claude-sonnet-4-6"
    }
  ]
}
```

</details>

## Disconnect

Click **Disconnect** on the same card, then click again to confirm.

- Each key Connect wrote goes back to the value it had before, or goes away if it did not exist.
- A key you edited by hand after Connect is yours, so Disconnect leaves it alone.
- In `modelPicker.options`, Disconnect removes the rows Connect added and keeps yours, including rows you added after Connect. A row of Connect's that you edited counts as yours.
- A `modelPicker` that Connect created goes away. A `modelPicker` that is not an object, or `options` that are not a list, Connect leaves alone.

## When something fails

<details>
<summary>Each error, its cause and the fix</summary>

| What you see | Cause | Fix |
| :-- | :-- | :-- |
| 401, "the access token is missing or wrong" | The token in `settings.json` is not the proxy's current one | On **Harnesses**, the card shows **Old access token**: click **Apply again** |
| The card shows **Points to another address** | You started the proxy on another port | Click **Connect** |
| The card shows **Out of date** | The routes or keys changed outside the settings page, for example in `.env` or `settings.json` by hand, and the proxy has not restarted since | Click **Apply again**, or restart the proxy |
| "`<name>` isn't described by this version's model catalog" | The name has no picker row, or Claude Code is older than 2.1.257 | Click **Apply again**, or update Claude Code |
| 404, `MODEL_NOT_ROUTED` | No route matches the model Claude Code asked for | Add a route with that name, or a `*` route |
| 503, `PROVIDER_NOT_SET_UP` | No entry of the route has a key | Save a key on **Providers** |
| 429, `ROUTE_COOLING_DOWN` | Every entry failed recently and is resting | Wait for the time in `retry-after`, or add another provider to the chain |
| Requests fail without reaching the proxy | The proxy is not running | Start `npx flex-patchbay` again |

</details>

Back to the [README](../../README.md).
