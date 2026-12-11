# Wire contracts

What each harness sends to flex-patchbay and expects back, and what each provider preset accepts and returns. The adapters in `src/server/upstream.*.ts` (Epic 3) and the inbound translators (Epic 4) are built against this file.

Every fact was read on 2026-11-21 from the official documentation, or from the vendor's own source code where the docs are silent, and carries its source. **Unverified** marks a fact no official page confirms; the code treats each one defensively, and `npm run smoke:providers` settles it once a real key is present. A probe sent without a key or with a fake key is marked **probe**.

## Harnesses

### Claude Code

Sources: `code.claude.com/docs/en/llm-gateway-connect.md`, `/llm-gateway-protocol.md`, `/llm-gateway`, `/model-config.md`, `/env-vars.md`.

- **Pointing it at the proxy.**
  - `ANTHROPIC_BASE_URL` takes the host only, without `/v1`; Claude Code appends `/v1/messages` itself.
  - `ANTHROPIC_AUTH_TOKEN` travels as `Authorization: Bearer`. `ANTHROPIC_API_KEY` travels as `x-api-key` and asks the user for a one-time approval. A credential in the wrong variable gets a 401.
  - The variables can live in the `env` block of `~/.claude/settings.json`.
- **Models.**
  - The model comes from `ANTHROPIC_MODEL`, `--model`, the `model` setting, or `/model`.
  - `ANTHROPIC_DEFAULT_OPUS_MODEL`, `_SONNET_`, `_HAIKU_` and `_FABLE_` set what each alias resolves to.
  - Requests carry Anthropic ids such as `claude-opus-4-8`. Without a Haiku override, background tasks use the main model.
  - Claude Code assumes a 1M context window for an id it does not know. `CLAUDE_CODE_MAX_CONTEXT_TOKENS` overrides that.
- **Endpoints.**
  - `POST /v1/messages` is required, and arrives as `/v1/messages?beta=true`: route on the path, not the full URL.
  - `POST /v1/messages/count_tokens` is optional; without it Claude Code estimates from characters.
  - `GET /v1/models?limit=1000` is called only when `CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY=1`. It has a 3-second timeout, fails on any redirect, sends both auth headers, and keeps only ids containing `claude` or `anthropic`. Its rows map only `id`, `display_name` and `description`, so discovery cannot carry route names.
  - `modelPicker` in user or managed settings (not project or local) adds `/model` rows: `{ options: [{ model, label?, description?, behavesAs? }], replaceBuiltInOptions? }` (2.1.242; `behavesAs` 2.1.257). `behavesAs` names a model the version knows and applies its capabilities and effort defaults; without it, 2.1.283 prints `"<id>" isn't described by this version's model catalog` for a name it does not know. Checked live on 2.1.283: a row with `behavesAs` silences it, a name with no row prints "Claude Code doesn't recognize the model".
  - `HEAD /api/hello` is a startup probe that can be refused safely.
- **Headers.**
  - `anthropic-version` (currently `2023-06-01`) and `anthropic-beta` arrive. The beta values change between releases, so the proxy keeps no allowlist of them.
  - Claude Code reads `retry-after` in whole seconds, `x-should-retry`, and `content-type: text/event-stream`.
- **Stream.**
  - Events must arrive as they are produced; a buffered response stalls Claude Code.
  - The full sequence must end with `message_delta` and then `message_stop`. A body that ends after a block has started but before `message_delta` counts as a dropped connection.
  - `ping` events must reach Claude Code. During a long thinking pause they are the only bytes on the wire, and without them its idle watchdog aborts. **Epic 4:** the proxy emits its own pings while it waits on an upstream or moves along a chain.
- **Body.**
  - Claude Code sends `thinking: {"type":"adaptive"}` (also for model ids it does not know), `output_config`, `context_management`, and tool fields such as `strict` and `defer_loading`. `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1` strips most of the beta fields.
  - The `system` array opens with an attribution block. `CLAUDE_CODE_ATTRIBUTION_HEADER=0` removes it.
- **Support note.** Anthropic's docs say it does not support routing Claude Code to non-Claude models through any gateway. Doing so works at the protocol level but is the user's own risk, and the Epic 7 setup guide says so.

### Codex CLI

Sources: `learn.chatgpt.com/docs/config-file/config-reference` and `/config-advanced` (`developers.openai.com/codex/*` redirects there); in `github.com/openai/codex`, the files `codex-rs/model-provider-info/src/lib.rs`, `codex-rs/core/src/client.rs`, `codex-rs/codex-api/src/sse/responses.rs`, `codex-rs/codex-api/src/endpoint/responses.rs` and `codex-rs/model-provider/src/bearer_auth_provider.rs`.

- **Pointing it at the proxy.**
  - In `~/.codex/config.toml`: `model`, `model_provider = "<id>"`, and a `[model_providers.<id>]` table with `name`, `base_url`, `env_key`, `http_headers` and `stream_idle_timeout_ms` (default 300000).
  - Reserved ids: `openai`, `ollama`, `lmstudio`, `amazon-bedrock`, `amazon-bedrock-runtime`, `gcp`.
  - `wire_api = "responses"` is the only value Codex accepts; `"chat"` is refused. So Codex needs `POST /v1/responses`.
  - `base_url` includes `/v1`, since Codex appends `/responses`.
  - The value of `env_key` travels as `Authorization: Bearer`. Without `env_key` or `experimental_bearer_token`, and with `requires_openai_auth` false, Codex sends no Authorization header; `http_headers` is a fixed map sent as is (`codex-rs/model-provider-info/src/lib.rs`, `codex-rs/model-provider/src/auth.rs`, read 2026-11-22). **Epic 6:** Connect writes the access token as `http_headers = { Authorization = "Bearer <token>" }`.
- **Request.**
  - Codex sends `Accept: text/event-stream` plus the headers `session-id`, `thread-id` and `x-client-request-id`.
  - Body fields: `model`, `stream: true`, `input[]`, `tools`, `tool_choice: "auto"`, `parallel_tool_calls`, `reasoning {effort, summary}`, `store: false`, `include: ["reasoning.encrypted_content"]`, `prompt_cache_key`, `text`. It never sends `previous_response_id`.
  - The instructions come as a `role: "developer"` message inside `input`.
  - Reasoning items, with their `encrypted_content`, come back in the next request's `input`.
  - Effort values are `low|medium|high|xhigh|max|ultra`.
  - Tool types: `function`, `namespace`, `tool_search`, `web_search`, `custom`.
- **Stream.**
  - Codex acts on `response.created` (it needs `response.id`), `response.output_item.added`, `response.output_item.done`, `response.output_text.delta`, `response.reasoning_summary_text.delta`, `response.reasoning_text.delta`, `response.completed`, `response.incomplete`, `response.failed` and `error`.
  - It ignores `response.function_call_arguments.delta`. **Epic 4:** each tool call must arrive complete in `response.output_item.done`.
  - The stream must end with `response.completed`, otherwise Codex fails with "stream closed before response.completed". `usage` is optional.
  - `response.incomplete` ends the turn as completed only when `incomplete_details.reason` is `interrupted`; any other reason, `max_output_tokens` included, ends it with a `ResponseIncomplete` error (`codex-rs/codex-api/src/sse/responses.rs`, read 2026-11-22). **Epic 6:** an answer cut by `max_tokens` stays `response.completed`.
- **Models.** `GET {base_url}/models` expects Codex's own catalog format, and a custom provider calls it only with `model_catalog_url` set (**unverified** at runtime).

### Hermes Agent

Sources: `hermes-agent.nousresearch.com/docs/integrations/providers` and `/docs/reference/environment-variables`; in `github.com/NousResearch/hermes-agent`, the files `agent/chat_completion_helpers.py`, `agent/transports/chat_completions.py` and `plugins/model-providers/custom/__init__.py`.

- **Pointing it at the proxy.**
  - In `~/.hermes/config.yaml`: `model.provider: custom`, `model.base_url` (with `/v1` in every example), `model.default`, `model.api_key` or `key_env`, and `model.context_length`.
  - Named endpoints go under `providers:` with a `transport` of `chat_completions`, `anthropic_messages` or `codex_responses`.
  - The environment alternative is `OPENAI_BASE_URL` plus `OPENAI_API_KEY`, with `HERMES_INFERENCE_MODEL` choosing the model.
- **Request.**
  - Hermes uses the OpenAI Python SDK: `POST {base_url}/chat/completions` with `Authorization: Bearer`, `stream: true` and `stream_options: {"include_usage": true}`.
  - It drops `stream_options` when it gets a 400 or 422, and switches the route to non-streaming when the answer is not a stream.
  - It sends `reasoning_effort` at the top level, `medium` by default on custom endpoints, and `max_tokens` or `max_completion_tokens` depending on the provider profile.
  - It reads reasoning from `delta.reasoning_content` or `delta.reasoning`, and sends it back as `reasoning_content`.
- **Stream.** Hermes treats the final usage chunk as proof that the stream finished. **Epic 4:** the proxy always ends with a usage chunk. **Epic 6:** a stream that fails after content ends with the error chunk, a usage chunk and `[DONE]`.
- **Models.** Unless `context_length` is pinned, Hermes reads the context length from `GET /v1/models`, falling back to 128K. It needs at least 64K.

### OpenCode

Sources: `opencode.ai/docs/config`, `/docs/providers`, `/docs/models`, `/docs/migrate-v1`, `/docs/zen`, and `opencode.ai/v1/docs/cli`, read on 2026-11-27.

- **Config.** Global config in `~/.config/opencode/opencode.json` or `opencode.jsonc` (comments and trailing commas allowed). `OPENCODE_CONFIG` names another file in the V1 CLI docs; whether V2 still reads it is unverified.
- **Provider (V2).** `providers.<id>` with `name`, `package` (`@opencode/ai/providers/openai-compatible`), `settings.baseURL`, `settings.apiKey` (sent as a bearer token) and `models.<id>` with `modelID`, `name` and `capabilities.tools`. V1's `provider`, `npm` and `options` still load.
- **Default model.** `model: "<provider>/<model>"`; the provider ends at the first `/`, so `flex-patchbay/zai/glm-4.5-flash` names the proxy's model `zai/glm-4.5-flash`.
- **Free models.** "Free-tier chat models require OpenCode", so the proxy does not route to them.

## Upstream: Anthropic Messages

Sources, all under `platform.claude.com/docs/en/`: `api/overview`, `api/versioning`, `api/migration-2026-10-21`, `api/errors`, `api/rate-limits`, `build-with-claude/streaming`, `build-with-claude/thinking`, `build-with-claude/effort`, `api/messages/create`, `build-with-claude/handling-stop-reasons`, `models/overview`, `api/models/list`, `api/messages/count_tokens`.

- **Headers.**
  - `anthropic-version: 2026-10-21` (the latest; the previous one is `2023-06-01`) and `content-type: application/json`.
  - The key goes in `Authorization: Bearer`, the main form, or in `x-api-key`, which is still supported. The client sends `x-api-key`, because Anthropic-compatible third parties accept it more widely.
  - No `anthropic-beta` is needed for core features.
- **Models.** Current ids: `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5` and `claude-fable-5-2`. Each has a 1M context and a 128K maximum output.
- **Body.**
  - Required fields: `model`, `max_tokens` and `messages`. `system` is a string or an array of text blocks.
  - Content blocks: `text`, `image` (source `base64`, `url` or `file`), `tool_use {id,name,input}`, `tool_result {tool_use_id, content, is_error}` (content can hold images), `thinking {thinking, signature}` and `redacted_thinking {data}`.
  - `tool_choice` is `auto`, `any`, `tool {name}` or `none`.
  - A final assistant message (prefill) gets a 400 on Claude 4.6 and later.
- **Breaking changes in `2026-10-21`.**
  - `temperature`, `top_p` and `top_k` get a 400, even at their default values. The client never sends them.
  - Opus 5.5 rejects `thinking: {type: "enabled"}` and `{type: "disabled"}`; thinking is always adaptive.
  - Opus 5.5 and Sonnet 5.5 reject forced tool use (`any` or `tool`) with a 400.
- **Thinking and effort.**
  - Effort goes in `output_config: {effort}`, with the values `low|medium|high|xhigh|max`.
  - `thinking.display` is `summarized` or `omitted`. The default on 5.x is `omitted`, which leaves the thinking text empty but keeps the signature.
  - In a tool-use turn, every `thinking` and `redacted_thinking` block goes back complete and unmodified, empty ones included. A modified block, or a changed `system`, `tools` or earlier message, gets a 400.
- **Stream.**
  - Order: `message_start`; then per block `content_block_start`, its `content_block_delta`s, and `content_block_stop`; then `message_delta`; then `message_stop`. `ping` can arrive anywhere, and unknown events are ignored.
  - Deltas: `text_delta`, `input_json_delta` (accumulate, then parse at stop), `thinking_delta`, and `signature_delta` (just before the stop).
  - `redacted_thinking` arrives whole, with no deltas.
  - Usage: input tokens and the cache counts come in `message_start`. `message_delta.usage` is cumulative.
  - An `error` event (example: `overloaded_error`) can arrive after an HTTP 200.
- **Stop reasons.** `end_turn`, `max_tokens`, `stop_sequence`, `tool_use`, `pause_turn`, `refusal` and `model_context_window_exceeded`. A refusal can arrive mid-stream after partial output.
- **Errors.**
  - Statuses: 400 `invalid_request_error`, 401 `authentication_error`, 402 `billing_error`, 403 `permission_error`, 404 `not_found_error`, 413, 429 `rate_limit_error`, 500 `api_error`, 504 `timeout_error`, 529 `overloaded_error`.
  - Body: `{type:"error", error:{type, message}, request_id}`.
  - A 429 with `enforced_spend_limit_reached` carries no `retry-after`.
  - Headers: `retry-after` in seconds, `anthropic-ratelimit-*`, `request-id`.
  - **Unverified:** whether an error body ever echoes the key, and which error types besides `overloaded_error` arrive inside the stream.
- **`GET /v1/models`.** It takes `limit` up to 1000 and returns `{data:[{id, display_name, ...}], has_more}`. `POST /v1/messages/count_tokens` returns `{input_tokens}`.

## Upstream: OpenAI-compatible presets

Every preset with a key takes `Authorization: Bearer`; Ollama, which has no key, gets no auth header. The table holds the differences the client must absorb.

| Preset | Output limit | Usage in stream | Reasoning request / stream field | Invalid key | `/models` validates the key |
|---|---|---|---|---|---|
| NVIDIA NIM | `max_tokens` only | `stream_options` documented for Bolt only; Ultra's schema has `additionalProperties:false` | `reasoning_effort` (Ultra `none/medium/high`) / `delta.reasoning_content` | 403 `application/problem+json` (probe) | no: public list (probe) |
| OpenRouter | both | always sent in an extra final chunk; `include_usage` has no effect | `reasoning {effort}` or `reasoning_effort` / `delta.reasoning`, `delta.reasoning_details` | 401 `{"error":{"message":"User not found."}}` (probe) | no: public list (probe); `GET /key` validates |
| Mistral | `max_tokens` only | must set `stream_options.include_usage` | `reasoning_effort` / `delta.content` turns into an array of `thinking` chunks | 401 `{"detail":"Invalid API Key"}` (probe) | yes (probe) |
| Cerebras | both (aliases, never both at once) | example shows `usage` on a chunk | `reasoning_effort` / `delta.reasoning` | 401 top-level `{"message":"Wrong API Key"}` (probe) | yes (probe) |
| Cloudflare | both on GLM | **unverified** | **unverified** | 401 v4 envelope `errors[].code 10000` (probe) | no `/models`: 405 (probe) |
| Google AI Studio | **unverified** | `stream_options.include_usage` (doc example) | `reasoning_effort` maps to thinking levels / **unverified** field | **400** `INVALID_ARGUMENT` "Please pass a valid API key" (probe) | yes, status 400 (probe) |

Sources:
- NVIDIA: `docs.api.nvidia.com/nim/reference/nvidia-nemotron-3-ultra-550b-a55b-infer`, `/nvidia-nemotron-3_5-bolt-e4b-infer`. The 3.5 Super VL and Lightning ids come from the public `GET /v1/models` list read on 2026-12-10.
- OpenRouter: `openrouter.ai/docs/api-reference/overview`, `/parameters`, `/chat-completion`, `/streaming`, `/errors`, `/limits`, and `/docs/guides/best-practices/reasoning-tokens`.
- Mistral: `docs.mistral.ai/openapi.yaml`, `/api/`, `/capabilities/reasoning/`, `/capabilities/function_calling/`, `/capabilities/vision/`, `/resources/known-limitations`, `/resources/error-glossary`.
- Cerebras: `inference-docs.cerebras.ai/api-reference/chat-completions`, `/api-reference/models/list-models`, `/support/error`, `/support/rate-limits`.
- Cloudflare: `developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/`, `/workers-ai/platform/errors/`, `/workers-ai/platform/limits/`, `/workers-ai/models/glm-4.7-flash/`, `/fundamentals/api/get-started/create-token/`.
- Google: `aistudio.google.com/docs/openai`, `/docs/thinking`, `/docs/troubleshooting`, `/docs/rate-limits`.

### Request rules the client follows

- **Output limit:** `max_tokens` on every preset. It is the one name NVIDIA and Mistral accept, and OpenRouter, Cerebras and Cloudflare GLM take it as an alias. Google's choice is **unverified**.
- **Usage:** `stream_options: {include_usage: true}` on every preset except NVIDIA NIM, whose Ultra schema rejects unknown fields. Without usage the canonical counts are zero.
- **Reasoning:** a canonical `effort` becomes top-level `reasoning_effort`, which every preset documents or accepts. `budgetTokens` has no portable field and is dropped.
  - **OpenAI refuses tools on Chat Completions for both preset models** (seen 2026-11-28 through the proxy). `gpt-6.2-sol` and `gpt-6.2-astra` answer 400 "Function tools with reasoning_effort are not supported for <model> in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'." with an effort sent and with none sent, since the model's default effort counts. Sending `"none"` answers 400 "'reasoning_effort' does not support 'none' with this model. Supported values are: 'low', 'medium', 'high', and 'xhigh'." A request without tools answers. Since 0.15.0 the `openai` preset speaks the Responses API instead (section "Upstream: OpenAI Responses" below).
- **Reasoning in the stream:** the client reads `delta.reasoning_content`, `delta.reasoning`, and Mistral's `thinking` chunks inside an array `delta.content`.
- **Tools:**
  - `tool_choice` is `auto`, `none`, `required` or `{type:"function", function:{name}}`; every documented preset accepts these.
  - Stream deltas carry `tool_calls[].index`, OpenRouter's only required field. The client keys tool calls by `index`, and invents an id when none arrives.
- **Tool results:** a `role: "tool"` message with string content. Images in a tool result go into a user message right after the tool messages, since tool content is text-only on most presets.
- **Images:** `{type:"image_url", image_url:{url}}` with a data URL or an http URL. Cerebras refuses http URLs; a provider that refuses an image answers 400, which moves the chain on.
- **Reasoning parts in history:** dropped. No preset defines a portable way to replay them.

### Stream end and errors

- **Finish reasons:** `stop`, `length`, `tool_calls`, `content_filter`, Mistral's `model_length`, and `error` (Mistral, OpenRouter). The client keeps the last finish reason seen, because OpenRouter repeats it on its usage chunk, and closes the message at `[DONE]` or at the end of the body.
- **Errors inside a 200 stream:** OpenRouter puts a top-level `error {code, message}` in a chunk, with `finish_reason: "error"`. For the other presets this is **unverified**, so the client treats both shapes as a failure on every preset.
- **Keep-alives:** OpenRouter sends SSE comments such as `: OPENROUTER PROCESSING`, which the parser skips.
- **Status remaps** (`upstream.failure.ts`, `STATUS_REMAPS`):
  - Google's 400 "Please pass a valid API key" becomes 401.
  - Cloudflare's codes 5007 (no such model), 5028 (deprecated) and 5035 (paid plan required) become 404, so only that entry cools down, not the whole provider.
  - NVIDIA's 202 ("poll for the result") and any other 2xx except 200 become 503.
  - An account out of credit becomes 402, which rests the whole provider as `billing`: any 4xx whose code is `insufficient_quota` or whose message says "no credits remaining" or "credit balance is too low". The message "exceeded your current quota" stays out: Gemini words an ordinary rate limit (429 `RESOURCE_EXHAUSTED`) that way. Seen on 2026-11-28: OpenAI answered 429 "You have no credits remaining. Add credits to continue using the API…", and Anthropic answered 400 `invalid_request_error` "Your credit balance is too low to access the Anthropic API…", not the 402 `billing_error` its docs list. **Unverified:** the `code` OpenAI sends with the first message; `insufficient_quota` is the documented one.
- **Error bodies the summary reads:**
  - `{error:{message}}` (OpenAI form)
  - `[{error:{...}}]` (Google on a stream)
  - `{errors:[{code,message}]}` (Cloudflare)
  - `{message, code}` (Cerebras)
  - `{detail}` (Mistral, NVIDIA)
- **Key echo:** no probe saw a key echoed. The redactor runs on every `detail` anyway.

### Provider check strategy (`provider.check.ts`, `provider.keycheck.ts`)

| Preset | Key check | Model list |
|---|---|---|
| Mistral, Cerebras, Google, Anthropic, NVIDIA NIM, custom | `GET /models` (Anthropic: `/v1/models?limit=1000`) with the key, then the same GET without it; see below | the keyed response; Google ids lose a `models/` prefix; Mistral `aliases[]` count |
| OpenRouter | `GET /key` | `GET /models` (public) |
| Cloudflare, Z.ai | 1-token streaming completion on the first configured model | that model only; the others stay `unknown` |
| OpenAI, Azure OpenAI, Google paid | as the first row | as the first row |

OpenAI and Azure OpenAI receive the output limit as `max_completion_tokens`; every other OpenAI-compatible preset receives `max_tokens`.

The check runs no model where a list exists (fix of 2026-11-25):

1. The keyed list answers 401 or 403: the key is rejected.
2. The same GET without the key answers 401 or 403: the list needs the key, so step 1 proved it. Two requests in all.
3. The list is public (NVIDIA): a `POST` to the chat path names a model from that list (a configured one that is listed, else the first id) with `messages: []`, first with the key, then without it. Keyed 401 or 403: rejected. Keyed 400 or 422 and anonymous 401 or 403: the key passed and only the empty body failed, so the key works. Keyed 400 or 422 and the same without the key: the provider refuses the body before it reads the key, so the key stays `unverified`. A keyed 404 is `unverified` too, because NVIDIA checks the model before the key.
4. A check that runs out of time is `timeout`, and nothing is sent after the request that timed out.

Measured on NVIDIA on 2026-11-25: an unknown model gets 404 with or without a key; for a listed model with an empty body, no key gets 401 "Unauthorized access", a wrong key 403 "Authorization failed", in 0.36 s; the developer's key passed the live Test.

A custom provider whose `/models` answers 404 or 405 falls back to the 1-token completion.

## Upstream: OpenAI Responses (0.15.0)

The `openai` preset, and a custom provider set to `openai-responses`, post to `{baseUrl}/responses` (`upstream.responses.ts`, `upstream.responses.body.ts`). Azure OpenAI stays on Chat Completions: its `/responses` route is **unverified**. The shapes below follow the inbound side Codex uses (Codex CLI section above) and the errors OpenAI returned.

- **Seen live** (2026-11-28, `gpt-6.2-sol`, effort `medium`): `response.created` with a `resp_` id, `response.output_item.added` with a `function_call` item, `response.function_call_arguments.delta` in six pieces, `response.output_text.delta`, and `response.completed` with usage. A `function_call` without `id` followed by its `function_call_output` was accepted on the next turn. The key Test passed through `/models`.
- **Not seen live:** `response.reasoning_summary_text.delta` (no summary came on these short turns), `response.incomplete`, `response.failed` and the stream `error` event. Their handling follows the documented shapes and is covered by tests only.

- **Request.** `model`, `instructions` (the top-level system), `input[]`, `tools` as `{type:"function", name, description, parameters, strict:false}`, `tool_choice` (`auto`, `none`, `required` or `{type:"function", name}`), `max_output_tokens`, `reasoning: {effort, summary:"auto"}` when an effort is asked, `stream: true`, `store: false`. No `stop`, `temperature` or `top_p`.
  - Input items keep the order of the parts, an assistant turn's text and calls interleaved; empty text is left out. Messages `{role, content}` with `input_text`, `input_image {image_url}` or, for the assistant, `output_text`; `function_call {call_id, name, arguments}` with no `id`, so OpenAI asks for no reasoning item; `function_call_output {call_id, output}`, text only, `Error: ` before a failed result; images from a tool result go in a user item right after.
  - A mid-conversation system message stays in place as a `role: "system"` item.
  - Reasoning is not carried between turns: `store` is false and no `encrypted_content` is asked for, so each turn reasons afresh.
- **Stream.** The client reads each event's `type`:
  - `response.created` opens the message with `response.id`.
  - `response.output_item.added` with a `function_call` item opens a tool call with its `call_id` and `name`; `response.function_call_arguments.delta` adds to it by `output_index`; when no delta came, `response.output_item.done` carries the whole `arguments`.
  - `response.output_text.delta` is text; `response.reasoning_summary_text.delta` is reasoning with no signature. Codex and the collected answers keep it; Claude Code does not see it, since the Anthropic formatter drops reasoning from any non-Anthropic upstream (`inbound.anthropic.format.ts`), as it does for Chat Completions.
  - `response.output_item.done` closes the parts of its `output_index`.
  - `response.completed` ends the turn, `tool_use` when a call was made, with `usage.input_tokens`, `output_tokens`, `input_tokens_details.cached_tokens` and `output_tokens_details.reasoning_tokens`. `response.incomplete` ends it as `max_tokens` (`max_output_tokens`) or `refusal` (`content_filter`).
  - `response.failed` and `error` fail the attempt: code `invalid_api_key` reads as 401, `rate_limit_exceeded` as 429, `insufficient_quota` as no credit, `invalid_prompt` and `context_length_exceeded` as 400, anything else as 500. A body that ends before `response.completed` fails as truncated.
  - Other events, such as `response.in_progress` and the `content_part` events, change nothing.

## Ollama (local preset)

Measured live on 2026-11-26 with Ollama 0.40.18 and `qwen3.5:4b-q4_K_M` on a CPU (`size_vram: 0`):

- `GET /v1/models` lists pulled models as `{ id, object: "model", owned_by: "library" }`, most recent first.
- `POST /v1/chat/completions` streams tool calls with `tool_choice` `auto` or `required`, ends with `finish_reason: "tool_calls"`, honors `stream_options.include_usage`, and ends with `data: [DONE]`. Deltas carry `reasoning`.
- Any bearer value is accepted; the proxy sends none for a provider without a key.
- The loaded context is 4,096 tokens by default (`/api/ps`), whatever the model allows (`/api/show`, 262,144 here). A longer prompt gets 400 at once: "the prompt is longer than the context length currently available to the model; shorten the prompt, adjust the context length in settings, or use a m...". The OpenAI endpoint takes no `num_ctx`.
- Headers arrive only after the whole prompt is read: 3,703 prompt tokens took 35 s on a Ryzen 5 8600G, about 105 tokens a second. The proxy's first-byte wait is 600 s for a provider without a key.

## Account quotas (0.12.0)

- A 429 whose `X-RateLimit-Remaining` is `0` and whose `X-RateLimit-Reset` is a time in epoch milliseconds more than 2 minutes away, or whose message names a per-day limit, is a quota of the account (`upstream.failure.ts`). The whole provider rests until the reset, 1 hour when none is given, at most one day (`fallback.policy.ts`).
- OpenRouter documents the three headers on free-model limit errors, with the reset in epoch milliseconds, and the limits as 20 a minute and 50 or 1,000 a day ([limits](https://openrouter.ai/docs/api/reference/limits)). The message `free-models-per-day` appears in reports outside OpenRouter's docs only.
- A reset under 2 minutes away, or one given as a duration such as `7.66s`, stays a per-model rate limit.

## Free model lists read from the provider (0.12.0)

- OpenRouter: `GET /api/v1/models` returns `data[]` with `id`, `pricing.prompt`, `pricing.completion`, `context_length` and `supported_parameters` ([models API](https://openrouter.ai/docs/api/api-reference/models/get-models)). The proxy keeps ids ending in `:free` with both prices at zero and `tools` in `supported_parameters` (`provider.freelist.ts`), when the key is saved or tested.
- NVIDIA NIM: `GET /v1/models` on the hosted endpoint is not documented, so its preset list stays by hand.
- Ollama: `POST /api/show` with `{ "model": "<id>" }` answers `capabilities`, such as `completion`, `tools` and `embedding`, since Ollama 0.6.4. Activate keeps models with `completion`.

## Free models measured with an agent-sized request

Measured on 2026-11-27 through `sendOpenAiChat`, each model asked to call a `read_file` tool, once with a short prompt and once with a system prompt of about 14,000 tokens, the size of a Claude Code turn:

- **Answer with a tool call in under 10 s at both sizes:** NIM `nvidia/nemotron-3-ultra-550b-a55b` and `nvidia/nemotron-3.5-bolt-e4b`, OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` and `nvidia/nemotron-3.5-super-vl:free`, Google `gemini-3.6-flash`, `gemini-3.5-flash-lite` and `gemini-4-hydrogen`, Z.ai `glm-4.5-flash`, and Cloudflare `@cf/zai-org/glm-4.7-flash`, the fastest of all (first byte in 1.1 s at agent size, checked with a token limited to Workers AI on one account).
- **Z.ai `glm-4.7-flash`:** answered in 4 to 11 s, and one try in three got 429 code 1305 "temporarily overloaded". Kept; a 429 moves on at once.
- **Groq, every chat model** (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`): 0.5 s at the short size, and 413 at the agent size, because the free organization allows 8,000 tokens a minute per model (`x-ratelimit-limit-tokens: 8000`). A 413 moved on at once, but Groq never helped an agent, so the developer removed the preset on 2026-11-27; a settings file that still names `groq` loads without it (`settings.retired.ts`), unless it defines `groq` in full as a custom provider.
- **Removed from the presets:** NIM `z-ai/glm-5.3-flash` sent no headers for 128 s or more on every try; OpenRouter `google/gemma-4-31b-it:free` got 429 on every try (`limit_source: upstream_provider_shared_pool`); Z.ai `glm-4.6v-flash` got 429 code 1305 on every try; Google `gemini-3.8-flash` failed 5 of 7 tries with 503 "high demand", sent after 15 to 60 s, or with no answer in 150 s; Cloudflare `@cf/ibm-granite/granite-4.0-h-micro` called the tool at both sizes, but at agent size its arguments arrived as a JSON string inside a string, which a harness reads as text instead of an object.
- A model that answers sends its headers within 10 s, so the first-byte wait for a provider with a key is 60 s, and an entry that times out rests 5 minutes.

## Nemotron 3.5 measured (2026-12-10)

The same request, sent with `fetch` to each provider's `/chat/completions`, asked for a `read_file` call once with a short prompt and once with a system prompt of about 12,000 tokens. Every model called the tool with object arguments:

| Provider | Model | Short | Agent size |
|---|---|---|---|
| NIM | `nvidia/nemotron-3.5-super-vl-120b-a12b` | 0.8 s | 1.3 s |
| NIM | `nvidia/nemotron-3-ultra-550b-a55b` | 1.7 s | 2.4 s |
| NIM | `nvidia/nemotron-3.5-lightning-30b-a3b` | 1.1 s | 0.9 s |
| NIM | `nvidia/nemotron-3.5-bolt-e4b` | 0.4 s | 1.4 s |
| OpenRouter | `nvidia/nemotron-3.5-lightning:free` | 0.6 s | 1.0 s |

- Through the proxy, a streamed Anthropic Messages request with thinking on, one tool and a 12,000-token system prompt ended in `tool_use` with object input on NIM Super VL (1.1 s) and Lightning (0.9 s) and on OpenRouter `super-vl:free` (1.2 s) and `lightning:free` (1.0 s).
- Super VL now leads the NIM and OpenRouter presets: NVIDIA reports 51.8% on SWE-bench Pro for 3.5 Super against 49.7% for 3 Ultra, with about 4.6 times fewer active parameters ([technical report](https://arxiv.org/abs/2610.38095)). The scores are NVIDIA's own.
- Nemotron 4 was announced on 2026-12-01 and ships in 2027; it joins after the same measurement.

## Facts that touch the presets

These facts were checked against the presets during Epic 3:

- **Mistral:** the model page names `mistral-large-4-0`, while the official Studio Agents quickstart uses the preset's `mistral-large-4` alias (`docs.mistral.ai/studio/agents/getting-started/quickstart`). The preset needs no change.
- **Google:** a 200 from `/models` proves the key exists, not that inference is enabled (troubleshooting page).

## Inbound translation rules (Epic 4)

Decisions the inbound translators take where the protocols do not line up. Each one is the project's own rule, not a vendor fact.

### Token counting

- **Anthropic route:** `POST /v1/messages/count_tokens` gets only `model`, `system`, `messages`, `tools`, `tool_choice` and `thinking`, the fields that count toward input. The answer's `input_tokens` is returned as is.
- **Any other route, or a failed native count:** a deterministic estimate (`inbound.tokens.ts`). The system prompt, messages and tools are serialized to JSON, image parts are left out, and the length is divided by 4 characters per token, rounded up. Each image then adds a fixed 1,600 tokens, roughly what Anthropic charges for a full-size image, so a base64 screenshot does not count as hundreds of thousands of tokens.
- The estimate exists so Claude Code can plan its context. It is not a billing figure and differs from what the upstream will report.

### Reasoning across protocols

- **Effort:** `none` turns reasoning off and `minimal` maps to `low`; `low` and `medium` pass through; any other value maps to `high`. From Claude Code, `thinking: {type:"disabled"}` turns reasoning off whatever the effort says, and `adaptive` or `enabled` with no effort turns it on at the provider's default.
- **Signed thinking through Codex:** a signed Anthropic thinking block, or a redacted one, leaves as a Responses `reasoning` item whose `encrypted_content` carries the text and signature (`flex-patchbay.reasoning.v1.` followed by base64url JSON). Codex returns the item in the next `input`, and the proxy replays the block to Anthropic unchanged. Encrypted content from any other source is ignored.
- **Signed thinking through Chat Completions:** the protocol has no field to carry a signature. When thinking is on and the last assistant turn has a tool call without signed Anthropic thinking, the Anthropic body leaves thinking off for that request and keeps the effort, since the API refuses such a tool turn with thinking on (`build-with-claude/thinking`; the rule in the Upstream section above).
