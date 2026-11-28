# Codex

This guide connects the Codex CLI to flex-patchbay through a Codex profile, so that `codex --profile flex-patchbay` sends its requests to the proxy while a plain `codex` keeps your usual setup. It covers what Connect writes, how to undo it, and what each error means. The steps were checked with Codex 0.171.0 on 2026-11-22.

## Fundamental concepts

| Concept | What it is |
| :-- | :-- |
| **Profile** | A file named `<name>.config.toml` beside Codex's `config.toml`. `codex --profile <name>` reads it on top of `config.toml` |
| **Model provider** | A `[model_providers.<id>]` table in `config.toml` that tells Codex where to send requests and which headers to add |
| **Route** | A flex-patchbay rule that maps the model name Codex asks for to an ordered chain of providers |

## Before you connect

1. Start flex-patchbay with `npx flex-patchbay`. The proxy starts in the background and the settings page opens in your browser.
2. On **Providers**, save a key for each provider your route uses.
3. On **Routes**, put your providers in order under **Any model** and save.
   - Codex has to ask for one name, and `auto` reaches that list.
   - A route for one name under **Advanced routes**, such as `mistral-large-4`, works too.
   - Until the **Any model** list or a route for one name exists, the Codex card shows "Add a route first".

The [Codex with Mistral example](../../examples/codex-mistral/README.md) is a ready route for this.

## Connect

On **Harnesses**, open the Codex card, pick `auto`, a route name or a provider model under **Model**, and click **Connect**.

A provider model is named `<provider>/<model>`, such as `zai/glm-4.5-flash`, and its label ends in `free` or `paid`. The proxy sends it to that provider first and then down the **Any model** list.

Connect writes two things into the Codex folder, which is `~/.codex`, or the folder that `CODEX_HOME` names:

1. a provider block, appended to `config.toml`;
2. a profile, `flex-patchbay.config.toml`, that selects that provider and your model.

<details>
<summary>The provider block, appended to <code>config.toml</code></summary>

```toml
# >>> flex-patchbay: written by flex-patchbay, removed by its Disconnect
[model_providers.flex-patchbay]
name = "flex-patchbay"
base_url = "http://127.0.0.1:4180/v1"
wire_api = "responses"
http_headers = { Authorization = "Bearer <access token>" }
# <<< flex-patchbay
```

</details>

<details>
<summary>The profile, written to <code>flex-patchbay.config.toml</code></summary>

```toml
# Written by flex-patchbay. Start Codex with: codex --profile flex-patchbay
model = "mistral-large-4"
model_provider = "flex-patchbay"
web_search = "disabled"
```

</details>

- The access token travels in `http_headers`, so Codex needs no environment variable for it.
- `web_search = "disabled"` turns off the hosted web search that Codex sends by default. The providers behind the proxy cannot run it, and the proxy refuses a request that asks for it.
- Before its first change, Connect copies an existing `config.toml` to `config.toml.flex-patchbay.bak`. The rest of the file stays as it was.

Then start Codex with the profile:

```sh
codex --profile flex-patchbay
```

Codex may print "Model metadata for `<name>` not found" when the route name is not an OpenAI model. The warning does not stop the turn.

## Disconnect

Click **Disconnect** on the same card, then click again to confirm.

- Disconnect removes Connect's block from `config.toml` and deletes the profile file.
- If nothing but Connect's block remains in `config.toml`, Disconnect deletes the file.

After Disconnect, `codex --profile flex-patchbay` does not fail on the missing profile. Codex 0.171 falls back to its default provider, OpenAI, and fails there with a 401 if you are not signed in. Use a plain `codex` instead.

## When something fails

<details>
<summary>Each error, its cause and the fix</summary>

| What you see | Cause | Fix |
| :-- | :-- | :-- |
| 401, "the access token is missing or wrong" | The token in `config.toml` is not the proxy's current one | On **Harnesses**, click **Apply again** |
| The card shows **Out of date**, or `tools[N].type web_search cannot run through this proxy` | The profile was written by flex-patchbay 0.6.0 or earlier, without `web_search = "disabled"` | Restart the proxy, which rewrites it, or click **Apply again** |
| The card says "this profile was not written by flex-patchbay" | A `flex-patchbay.config.toml` of your own already exists | Rename or delete that file, then connect |
| The card says `model_providers.flex-patchbay` "is already defined outside the flex-patchbay block" | `config.toml` defines that provider by hand | Remove your own definition, then connect |
| 404, `MODEL_NOT_ROUTED` | The profile's model has no route | Add the route, or pick another model and click **Apply again** |
| 503, `PROVIDER_NOT_SET_UP` | No entry of the route has a key | Save a key on **Providers** |
| "Reconnecting... 1/5" and then a connection error | The proxy is not running | Start `npx flex-patchbay` again |

</details>

Back to the [README](../../README.md).
