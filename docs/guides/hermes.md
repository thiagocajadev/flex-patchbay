# Hermes Agent

This guide connects Hermes Agent to flex-patchbay as a custom endpoint, so that Hermes sends its requests to the proxy and the proxy sends each one down your fallback chain. It covers what Connect changes in Hermes' `config.yaml`, how to undo it, and what each error means.

## Before you connect

1. Start flex-patchbay with `npx flex-patchbay`. The proxy starts in the background and the settings page opens in your browser.
2. On **Providers**, save a key for each provider your route uses.
3. On **Routes**, put your providers in order under **Any model** and save. Hermes asks for one default model, and `auto` reaches that list. A route for one name under **Advanced routes**, such as `claude-sonnet-5-5`, works too. Until the **Any model** list or a route for one name exists, the Hermes card shows "Add a route first".

The [Hermes with Claude example](../../examples/hermes-claude/README.md) is a ready route for this.

## Connect

On **Harnesses**, open the Hermes card, pick `auto` or a route name under **Model**, and click **Connect**. Connect writes these keys under `model` in Hermes' `config.yaml`:

| Key | Value |
| :-- | :-- |
| `provider` | `custom`, the Hermes name for an endpoint you run yourself |
| `base_url` | The proxy address with `/v1`, for example `http://127.0.0.1:4180/v1` |
| `default` | The route name you picked |
| `api_key` | The proxy's access token, which proves the request comes from your harness |

Connect edits the file in place, so your comments, key order and other settings stay. Before its first change, it copies the file to `config.yaml.flex-patchbay.bak` beside it.

The file is `config.yaml` inside the Hermes folder:

- the folder that `HERMES_HOME` names, when it is set;
- on Windows, `%LOCALAPPDATA%\hermes`, when that folder exists;
- otherwise `~/.hermes`.

Then run `hermes` as usual. The **Status** screen lists each request and the provider that answered it.

## Disconnect

Click **Disconnect** on the same card, then click again to confirm. Each key Connect wrote goes back to the value it had before, or goes away if it did not exist. A key you edited by hand after Connect is yours, so Disconnect leaves it alone.

## When something fails

| What you see | Cause | Fix |
| :-- | :-- | :-- |
| 401, "the access token is missing or wrong" | The `api_key` in `config.yaml` is not the proxy's current one | On **Harnesses**, the card shows **Old access token**: click **Apply again** |
| The card shows **Points to another address** | You started the proxy on another port | Click **Connect** |
| The card shows **File cannot be read** | `config.yaml` is not valid YAML, or its `model` entry is not a mapping | Fix the file, or restore it from the `.flex-patchbay.bak` copy |
| 404, `MODEL_NOT_ROUTED` | The default model has no route | Add the route, or pick another model and click **Apply again** |
| 503, `PROVIDER_NOT_SET_UP` | No entry of the route has a key | Save a key on **Providers** |
| 429, `ROUTE_COOLING_DOWN` | Every entry failed recently and is resting | Wait for the time in `retry-after`, or add another provider to the chain |

Back to the [README](../../README.md).
