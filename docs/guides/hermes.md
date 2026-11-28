# Hermes Agent

This guide connects Hermes Agent to flex-patchbay as a named custom provider, Flex Patchbay, so that Hermes sends its requests to the proxy and the proxy sends each one down your fallback chain. It covers what Connect changes in Hermes' `config.yaml`, how to undo it, and what each error means.

## Before you connect

1. Start flex-patchbay with `npx flex-patchbay`. The proxy starts in the background and the settings page opens in your browser.
2. On **Providers**, save a key for each provider your route uses.
3. On **Routes**, put your providers in order under **Any model** and save.
   - Hermes asks for one default model, and `auto` reaches that list.
   - A route for one name under **Advanced routes**, such as `claude-sonnet-5-5`, works too.
   - Until the **Any model** list or a route for one name exists, the Hermes card shows "Add a route first".

The [Hermes with Claude example](../../examples/hermes-claude/README.md) is a ready route for this.

## Connect

On **Harnesses**, open the Hermes card, pick `auto`, a route name or a provider model under **Model**, and click **Connect**. Connect adds a provider entry under `providers` in Hermes' `config.yaml` and selects it under `model`:

| Key | Value |
| :-- | :-- |
| `providers.flex-patchbay.api` | The proxy address with `/v1`, for example `http://127.0.0.1:4180/v1` |
| `providers.flex-patchbay.api_key` | The proxy's access token, which proves the request comes from your harness |
| `providers.flex-patchbay.name` | `Flex Patchbay`, the name Hermes shows for the connection |
| `model.provider` | `custom:flex-patchbay`, which selects that entry |
| `model.default` | The route name you picked |

This is the Hermes form for a named custom provider, described under "Named Custom Providers" in the Hermes provider docs.

The file is `config.yaml` inside the Hermes folder:

- the folder that `HERMES_HOME` names, when it is set;
- on Windows, `%LOCALAPPDATA%\hermes`, when that folder exists;
- otherwise `~/.hermes`.

Then run `hermes` as usual. The **Status** screen lists each request and the provider that answered it.

To switch routes inside a Hermes session, name the provider and the route: `/model custom:flex-patchbay:nemotron`. The picker lists what the proxy offers on `/v1/models`: the route names, `auto`, and each model of a provider that can answer, named `<provider>/<model>`: a free provider with its key saved, or a paid one you allowed.

<details>
<summary>How Connect edits <code>config.yaml</code> without touching the rest</summary>

Connect changes only the lines in the table:

- A value it replaces keeps its quotes.
- A key it adds goes at the end of its block, with the indentation of its neighbours.
- A new `providers` block goes at the end of the file.
- Every other byte, comments and spacing included, stays as it was.

Before its first change, Connect copies the file to `config.yaml.flex-patchbay.bak` beside it.

</details>

<details>
<summary>Connected with 0.9.1 or earlier?</summary>

Those versions wrote `provider: custom` with `base_url` and `api_key` under `model`. The card then shows **Points to another address**: click **Connect** once. It moves the file to the form in the table and puts `model.base_url` and `model.api_key` back to what they were before your first Connect.

</details>

## Disconnect

Click **Disconnect** on the same card, then click again to confirm.

- Each key Connect wrote goes back to the value it had before, or goes away if it did not exist.
- The `providers.flex-patchbay` entry goes away with it, along with a `providers` block Connect created.
- When nothing was edited by hand in between, the file comes back byte for byte.
- A key you edited by hand after Connect is yours, so Disconnect leaves it alone.

## When something fails

<details>
<summary>Each error, its cause and the fix</summary>

| What you see | Cause | Fix |
| :-- | :-- | :-- |
| 401, "the access token is missing or wrong" | The `api_key` in `config.yaml` is not the proxy's current one | On **Harnesses**, the card shows **Old access token**: click **Apply again** |
| The card shows **Points to another address** | You started the proxy on another port, or Connect ran with 0.9.1 or earlier | Click **Connect** |
| The card shows **File cannot be read** | `config.yaml` is not valid YAML, or its `model` or `providers` entry is not a mapping | Fix the file, or restore it from the `.flex-patchbay.bak` copy |
| 404, `MODEL_NOT_ROUTED` | The default model has no route | Add the route, or pick another model and click **Apply again** |
| 503, `PROVIDER_NOT_SET_UP` | No entry of the route has a key | Save a key on **Providers** |
| 429, `ROUTE_COOLING_DOWN` | Every entry failed recently and is resting | Wait for the time in `retry-after`, or add another provider to the chain |

</details>

Back to the [README](../../README.md).
