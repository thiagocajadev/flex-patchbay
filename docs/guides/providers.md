# Provider notes

This page lists the fifteen providers that flex-patchbay ships as presets: what each free tier allows and what each provider does with the prompts you send. It serves anyone choosing which provider to put first in a chain, and anyone about to send private code through a free tier.

Every fact below was read on the provider's own pages on **2026-11-22** (Z.ai, the paid Google models, OpenAI and Azure OpenAI on **2026-11-26**), and each one links to its source. Free tiers change within months, so check the source before you rely on a number. A fact no official page confirmed is marked **unverified**.

## Fundamental concepts

| Concept | What it is |
| :-- | :-- |
| **Free tier** | Use of a provider's API without paying and, unless noted, without a card |
| **Paid provider** | A preset marked `paid`. The proxy skips it until its settings say `"allowPaid": true` |
| **Daily cap** | `dailyRequestCap`, an optional number of requests per day for any provider, counted until local midnight. Past it, the proxy moves to the next entry of the chain |
| **Data use** | Whether the provider uses your prompts and outputs to train or improve its models, and how long it keeps them |

## At a glance

| Preset | Tier in the preset | Free API access | Uses what you send to improve models |
| :-- | :-- | :-- | :-- |
| `nvidia-nim` | free | Trial credits, amount not stated | Yes by section 3.3 of the trial terms, though section 2.3 says otherwise; no opt-out |
| `openrouter` | free | `:free` models, 50 requests a day | Not by OpenRouter; the upstream provider is unverified |
| `mistral` | paid | No, by the current docs | Free mode may train, with an opt-out; the docs give Free mode no API access |
| `cerebras` | paid | No; 5 USD trial after adding a card | No |
| `cloudflare` | free | 10,000 neurons a day | No |
| `google` | free | Yes, limits shown in AI Studio | Yes on the free tier, outside the EEA, UK and Switzerland |
| `zai` | free | Three GLM Flash models, no card; limits shown in the console | Not without your consent, by the API terms |
| `ollama` | free | Runs on your computer, no key and no quota | Nothing leaves your computer |
| `google-paid` | paid | No; a project with billing and 5 USD prepaid | No, on paid use |
| `openai` | paid | No | Unverified for this page |
| `azure-openai` | paid | No | Unverified for this page |
| `deepseek` | paid | No | Unverified for this page |
| `moonshot` | paid | No | Unverified for this page |
| `xai` | paid | No | Unverified for this page |
| `anthropic` | paid | No | No, by default |

## Sending private code

Two presets use what you send on their free tier to improve their models: NVIDIA NIM and Google AI Studio. Mistral may train on Free mode use unless you opt out, though its docs give Free mode no API access. On OpenRouter it depends on the upstream provider. Keep confidential code on a provider that does not train, such as Cloudflare or Cerebras, or on a paid tier.

## Each provider

Click a provider to open its free tier, its data use and its setup notes.

<a id="nvidia-nim-nvidia-nim"></a>

<details>
<summary><strong>NVIDIA NIM</strong> (<code>nvidia-nim</code>)</summary>

**Free tier.** NVIDIA offers free credits "for application prototyping" and names no amount ([FAQ](https://docs.api.nvidia.com/nim/docs/faq)). The trial terms limit the credits to trial use; production needs a paid subscription ([trial terms](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf), sections 1.2 and 1.4). The credit amount and the request rate are unverified: only forum posts give numbers.

**Data use.** The trial terms contradict themselves. Section 2.3 says NVIDIA does not store content after each session. Section 3.3 says NVIDIA collects your content and the generated content "to improve NVIDIA products and services, including AI models". No opt-out appears in the terms ([trial terms](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf)).

**Note.** NVIDIA's streams carry no token counts, because NVIDIA rejects the `stream_options` field that asks for them. Harnesses show 0 tokens for its answers.

</details>

<a id="openrouter-openrouter"></a>

<details>
<summary><strong>OpenRouter</strong> (<code>openrouter</code>)</summary>

**Free tier.** Models whose id ends in `:free` allow 20 requests per minute and 50 per day, or 1,000 per day after you have bought at least 10 credits. The limits belong to the account: more keys or accounts do not raise them ([limits](https://openrouter.ai/docs/api-reference/limits), [FAQ](https://openrouter.ai/docs/faq)). Whether the per-minute limit counts each model apart, and whether a card is needed, is unverified.

**Free models.** When you save or test the key, the proxy reads OpenRouter's model list and keeps every `:free` model at zero price that supports tools ([models API](https://openrouter.ai/docs/api/api-reference/models/get-models)).

- The preset's three Nemotron models (3.5 Super VL, 3 Ultra, 3.5 Lightning) stay first, a free model no longer listed is dropped, and a new one joins at the end, longest context first. A list you saved earlier keeps its own order.
- `google/gemma-4-31b-it:free` stays out, since it answered 429 on every try in the measurement of 2026-11-27.
- A free model you delete from the list comes back on the next Test or key save while OpenRouter still lists it. To skip it, list the OpenRouter models you want in the route instead of **Automatic (best)**.
- An answer with no free tool model at all leaves the list as it was.

**Daily cap.** When the free daily cap runs out, OpenRouter answers 429 with `X-RateLimit-Remaining: 0` and a reset at the next UTC midnight. The whole provider then rests until that reset, so the proxy stops trying its other free models, which share the cap ([limits](https://openrouter.ai/docs/api/reference/limits)).

**Data use.** OpenRouter does not log prompts or completions unless you opt in ([FAQ](https://openrouter.ai/docs/faq)). A privacy setting stops OpenRouter from routing to providers that train on your data ([provider logging](https://openrouter.ai/docs/guides/privacy/provider-logging)). Whether the free endpoints train on what you send is unverified.

</details>

<a id="mistral-mistral-paid"></a>

<details>
<summary><strong>Mistral</strong> (<code>mistral</code>, paid)</summary>

**Free tier.** The current docs say Free mode "doesn't include API access" and that creating API keys needs billing ([usage limits](https://docs.mistral.ai/admin/billing-usage/usage-limits)). A May 2026 announcement mentions a free "Experiment" API plan ([announcement](https://mistral.ai/news/vibe-agent/)), which no current docs page describes. The preset follows the docs and ships as `paid`.

**Data use.** In Free mode, Mistral may use your inputs and outputs to train its models, and you can opt out in the admin panel ([training](https://help.mistral.ai/en/articles/347617-do-you-use-my-user-data-to-train-your-artificial-intelligence-models), [opt-out](https://help.mistral.ai/en/articles/455207-can-i-opt-out-of-my-input-or-output-data-being-used-for-training)). The opt-out does not cover Labs and Public Preview models. Both preset models are generally available ([models](https://docs.mistral.ai/models.md)). Retention is unverified.

</details>

<a id="cerebras-cerebras-paid"></a>

<details>
<summary><strong>Cerebras</strong> (<code>cerebras</code>, paid)</summary>

**Free tier.** None that lasts. A new account receives 5 USD in credits after adding a payment method, and they expire after 30 days. Trial limits: `gpt-oss-120b` allows 5 requests per minute and 1 million tokens per day; `qwen-3.8-27b` allows 300 requests per minute ([rate limits](https://inference-docs.cerebras.ai/support/rate-limits), [pricing](https://www.cerebras.ai/pricing)).

**Data use.** The terms do not let Cerebras train on your content ([terms](https://www.cerebras.ai/terms-of-service)), and the privacy policy says inference inputs and outputs are not retained ([privacy](https://www.cerebras.ai/privacy-policy)).

</details>

<a id="cloudflare-workers-ai-cloudflare"></a>

<details>
<summary><strong>Cloudflare Workers AI</strong> (<code>cloudflare</code>)</summary>

**Free tier.** 10,000 neurons per day in total for the account, reset at 00:00 UTC ([pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)). A neuron is Cloudflare's unit of compute: one million input tokens cost 5,500 neurons on `glm-4.7-flash`, so the free allowance covers about 1.8 million input tokens a day, around 120 short Claude Code turns and fewer as a conversation grows. Free text models allow 300 requests per minute ([limits](https://developers.cloudflare.com/workers-ai/platform/limits/)). Whether a card is needed is unverified.

**Data use.** Cloudflare does not use Workers AI content to train models and does not keep inputs and outputs once the request is served ([data usage](https://developers.cloudflare.com/workers-ai/platform/data-usage/)).

**Setup.** The base URL carries your account id, so save `CLOUDFLARE_ACCOUNT_ID` next to the key. The key is a Cloudflare API token. Under **My Profile** → **API Tokens** → **Create token**, the **Workers AI** template grants Workers AI Read and Edit; change its account from **All accounts** to yours and add no Zone policy, so the token cannot touch your sites ([OpenAI compatibility](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/)).

</details>

<a id="google-ai-studio-google"></a>

<details>
<summary><strong>Google AI Studio</strong> (<code>google</code>)</summary>

**Free tier.** All three preset models are free of charge on the free tier ([pricing](https://aistudio.google.com/docs/pricing)). The numeric limits show only inside AI Studio, and they apply per project, not per key ([rate limits](https://aistudio.google.com/docs/rate-limits)).

**Data use.** On the free tier, Google uses your content to improve its products, human reviewers may read it, and the terms offer no opt-out. Google asks you not to send sensitive, confidential or personal information. Paid use is not used to improve products. In the EEA, the UK and Switzerland, the paid terms apply to free use too ([terms](https://aistudio.google.com/docs/terms)).

</details>

<a id="zai-zai"></a>

<details>
<summary><strong>Z.ai</strong> (<code>zai</code>)</summary>

**Free tier.** GLM-4.7-Flash, GLM-4.5-Flash and GLM-4.6V-Flash are free on the API; GLM-5.3-Flash and GLM-4.7-FlashX are paid ([pricing](https://docs.z.ai/guides/overview/pricing)). A new account and key need no card (checked by hand on 2026-11-26). Whether "free" is permanent, the request limits and the exact model ids are unverified: the limits show only in the logged-in console. GLM-4.7-Flash offers a 200K context ([GLM-4.7](https://docs.z.ai/guides/llm/glm-4.7)); the API accepts only `tool_choice: "auto"` ([chat completion](https://docs.z.ai/api-reference/llm/chat-completion)).

**Data use.** The API terms say Z.ai will not use your content to develop or improve its services unless you agree, and that it does not store API content beyond what serving the request needs; no retention period is given. Data is processed mainly in Singapore, the contracting company is Jingsheng Hengxing Technology Pte. Ltd. in Singapore, and the terms follow Singapore law ([privacy](https://docs.z.ai/legal-agreement/privacy-policy), [terms](https://docs.z.ai/legal-agreement/terms-of-use)).

**Before you use it.** The terms forbid access "through unauthorized third-party software"; they do not define it, and Z.ai's own docs show its API in third-party coding tools. Z.ai is the international platform of Zhipu AI, which the US Department of Commerce added to its Entity List on 2025-01-16 (90 FR 4617), a restriction on US export to Zhipu, not on using its API from elsewhere; whether it covers the Singapore company is unverified. Read both before you send company code.

</details>

<a id="google-ai-studio-paid-models-google-paid-paid"></a>

<details>
<summary><strong>Google AI Studio, paid models</strong> (<code>google-paid</code>, paid)</summary>

**What it adds.** Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Argon and Gemini 3.1 Pro Preview, which the free tier does not offer: "Gemini 4 Neon is not available on the Free tier" ([pricing](https://aistudio.google.com/docs/pricing)). The preset uses the same `GEMINI_API_KEY` as `google`, because a key follows the billing of its project ([billing](https://aistudio.google.com/docs/billing)). The project needs a linked billing account and at least 5 USD prepaid; with no balance, requests fail with 402. Whether these models answer through the OpenAI-compatible endpoint is unverified until a live check.

</details>

<a id="openai-chatgpt-openai-paid"></a>

<details>
<summary><strong>OpenAI (ChatGPT)</strong> (<code>openai</code>, paid)</summary>

**What it adds.** `gpt-6.2-sol`, the everyday model (2 USD in, 10 USD out per million tokens), then `gpt-6.2-astra`, the most capable (8 and 40). Since 0.15.0 the preset speaks the Responses API (`/v1/responses`): on Chat Completions both models refused tools with reasoning, so every agent turn fell to the next provider (seen 2026-11-28, [wire contracts](../wire-contracts.md#upstream-openai-responses-0150)). Through the Responses API both answer tool calls, checked live with `gpt-6.2-sol`. The reasoning summary reaches Codex but not Claude Code, and no reasoning is carried from one turn to the next. `gpt-6.1-terra` and `gpt-6-luna` are still left out until checked live ([models](https://developers.openai.com/api/docs/models)). The API has no free tokens; the "Free" usage tier is a spending cap ([rate limits](https://developers.openai.com/api/docs/guides/rate-limits)). This is the OpenAI API with an API key, not a ChatGPT subscription.

</details>

<a id="microsoft-azure-openai-azure-openai-paid"></a>

<details>
<summary><strong>Microsoft Azure OpenAI</strong> (<code>azure-openai</code>, paid)</summary>

**What it adds.** OpenAI models deployed in your own Azure resource, through the v1 route `https://<resource>.openai.azure.com/openai/v1`, which needs no `api-version` and takes the key as a bearer token ([v1 API](https://learn.microsoft.com/en-us/azure/foundry/openai/api-version-lifecycle), [endpoints](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/endpoints)). Save the resource name as `AZURE_OPENAI_RESOURCE` next to the key. The model is your deployment name; the preset expects deployments named after the models, `gpt-6.2-sol` and `gpt-6.2-astra`, which is Azure's default. Other names go in a custom provider with the same address. Microsoft's own MAI models use another route that takes the key in an `api-key` header, which the proxy does not send, so they are not in the preset.

</details>

<a id="deepseek-deepseek-paid"></a>

<details>
<summary><strong>DeepSeek</strong> (<code>deepseek</code>, paid)</summary>

**What it adds.** `deepseek-flash` (DeepSeek V4.1 Flash), then `deepseek-v4-pro`, both with tool calls and a 1M-token context ([pricing](https://api-docs.deepseek.com/quick_start/pricing)). Save the key as `DEEPSEEK_API_KEY`. The preset uses DeepSeek's Anthropic-compatible endpoint, `https://api.deepseek.com/anthropic` ([Anthropic API](https://api-docs.deepseek.com/guides/anthropic_api)): thinking is on by default, and a tool turn whose reasoning is not sent back gets 400 on the OpenAI endpoint ([thinking mode](https://api-docs.deepseek.com/guides/thinking_mode)), while the Anthropic endpoint carries it as thinking blocks. Not checked live yet.

</details>

<a id="moonshot-kimi-moonshot-paid"></a>

<details>
<summary><strong>Moonshot (Kimi)</strong> (<code>moonshot</code>, paid)</summary>

**What it adds.** `kimi-k3.1-pro`, then `kimi-k3.1-pro-highspeed`, both with tool calls ([models](https://platform.kimi.ai/docs/models.md)). Save the key as `MOONSHOT_API_KEY`. Kimi K3.1 Pro always thinks and asks for the assistant message back unchanged in tool calls ([quickstart](https://platform.kimi.ai/docs/guide/kimi-k3-1-pro-quickstart)), so the preset uses the Anthropic-compatible endpoint `https://api.moonshot.ai/anthropic` ([API overview](https://platform.kimi.ai/docs/api/overview)). The `kimi-k2` models are deprecated. Not checked live yet.

</details>

<a id="xai-grok-xai-paid"></a>

<details>
<summary><strong>xAI (Grok)</strong> (<code>xai</code>, paid)</summary>

**What it adds.** `grok-4.7`, then `grok-4.3` ([models](https://docs.x.ai/docs/models)). Save the key as `XAI_API_KEY`. xAI retired its Anthropic endpoint and marks Chat Completions deprecated in favor of its Responses API ([legacy](https://docs.x.ai/developers/model-capabilities/legacy/chat-completions)); the proxy's Responses upstream is checked only against OpenAI, so this preset stays on Chat Completions, which still answers. Reasoning models refuse `stop` there with 400, so the proxy never sends it to xAI ([reasoning](https://docs.x.ai/docs/guides/reasoning)). Not checked live yet.

</details>

<a id="anthropic-anthropic-paid"></a>

<details>
<summary><strong>Anthropic</strong> (<code>anthropic</code>, paid)</summary>

**Free tier.** The rate-limit page lists paid usage tiers only, and new organizations may start in a lower Evaluation tier ([rate limits](https://platform.claude.com/docs/en/api/rate-limits)). No free API credits appear there; the pricing page was not read, so the absence is unverified.

**Data use.** Anthropic does not train on API inputs or outputs by default ([training](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training)) and deletes them within 30 days, with exceptions such as zero data retention agreements and policy enforcement ([retention](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data)).

</details>

<a id="ollama-ollama-local"></a>

<details>
<summary><strong>Ollama</strong> (<code>ollama</code>, local)</summary>

**What it is.** Ollama runs models on your own computer, so it needs no key, has no quota, and nothing you send leaves the machine. The preset talks to `http://127.0.0.1:11434/v1`, Ollama's OpenAI-compatible endpoint.

**Turn it on.**

1. Install Ollama, pull a model (`ollama pull qwen3.5:4b-q4_K_M` is a light one for coding), and keep Ollama open.
2. On **Providers**, click **Activate** on the Ollama row. The proxy reads the installed models, puts Ollama at the end of the **Any model** list, and adds its models to the harness pickers as `ollama/<model>`.
3. After you pull another model, click **Update models**.

Embedding models such as `nomic-embed-text` are left out: the proxy asks Ollama's `/api/show` for each model's capabilities and keeps those that chat, and keeps a model whose capabilities cannot be read. **Deactivate** takes its models out of the pickers; Ollama stays in the list and is skipped.

**Context length.** Ollama loads a model with a 4,096-token context by default, and a coding agent's prompt is larger: Claude Code's alone is about 15,000 to 20,000 tokens. Past the limit, Ollama answers 400 with "the prompt is longer than the context length", which the **Status** screen shows, and the proxy moves on to the next provider. Raise **Context length** in Ollama's settings to 32k or more, or set `OLLAMA_CONTEXT_LENGTH=32768` for your user, then restart Ollama. A larger context uses more memory.

**Speed.** Without a supported GPU, Ollama runs on the CPU. On a Ryzen 5 8600G it read about 105 prompt tokens a second and sent nothing until the whole prompt was read, so an agent's first turn can take minutes. The proxy waits up to 600 seconds for the first byte of a provider without a key, instead of 60. Claude Code gives up on a request after 300 seconds, so on a CPU it may close the request before Ollama answers.

**Another address.** Ollama on another port or machine goes in `settings.json` as `{ "id": "ollama", "baseUrl": "http://<host>:<port>/v1" }`.

</details>

## A provider that is not here

Any endpoint that speaks OpenAI Chat Completions, the OpenAI Responses API or Anthropic Messages can join a chain. On **Providers**, click **Add provider** and fill in its id, name, protocol, base URL, key variable, model ids and tier. Pick **OpenAI Responses** only for an endpoint that serves `/responses` the way OpenAI does; it was checked against OpenAI alone.

**Keys and hosts.** A key you save on **Providers** is kept for the host of every provider that names it at that moment, and reaches no other host. A provider added later that names the same key, or a base URL moved to another host, shows the key as saved for its old host and is not ready until you save the key again on its row. The same holds for a key the provider reads from an environment variable, such as `GITHUB_TOKEN`: save it once on the page to send it to that provider. A preset's own key needs no save, since its host is fixed.

Back to the [README](../../README.md).
