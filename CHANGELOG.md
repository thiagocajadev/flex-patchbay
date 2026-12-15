# Changelog

This file records the notable changes to flex-patchbay, newest first. The format follows Keep a Changelog, and the project follows Semantic Versioning. `npm run bump <type>` promotes `## [Unreleased]` to a version on release.

## [Unreleased]

### Added

### Fixed

## [0.20.1] - 2026-12-15

### Fixed

- **Automatic updates** on **Status** no longer sits switched off and grayed out with no reason beside it. A proxy that cannot install a new version by itself (an `npm link` checkout, a checkout, an `npx` run, or one started with `--foreground`) now leaves the switch out, and the **Updates** row above says why. A global install shows it as before.
- The settings page shows less at once. On **Status**, the **Proxy** card keeps its header, with **Restart** beside the version and process, and the **Updates** row in view. **Start with the system**, **App shortcut**, the update switches and the stop command fold into **Options**. On **Harnesses**, each harness folds to one line with its name, model and state, and a harness whose state needs attention starts open. On **Providers**, the free, paid and custom groups fold, each with how many of its providers are ready. A group with a ready provider starts open, and on a fresh install only the free group does. Each section stays as you left it while the page refreshes.

## [0.20.0] - 2026-12-15

### Added

- Retranca on **Harnesses**, on Windows. **Connect** writes the proxy's access token into the Windows Credential Manager entry `retranca/flex-patchbay-token`, a generic credential kept for this machine, which Retranca reads, so Retranca uses the running proxy without a pasted key. **Disconnect** deletes the entry. When the token changes, the proxy rewrites the entry if it holds an old token, and never creates one that is absent. Checking the entry never changes it: a PowerShell helper receives the token on stdin and answers only whether the stored one is absent, the same or different, so the stored token never comes back into the proxy. Retranca calls the proxy only at `127.0.0.1:4180`, so a proxy on another port shows the card with Connect disabled and no Disconnect, and never writes or deletes the token of the proxy at 4180. The card is hidden outside Windows.

## [0.19.0] - 2026-12-13

### Added

- Releases come from this repository's CI with npm provenance. A pushed tag `v<version>` runs `.github/workflows/release.yml`, which checks that the tag matches `package.json`, runs the checks once, and stages the version through npm trusted publishing, with no stored token. The maintainer approves the staged version with 2FA before it becomes `latest`. This is the first version published this way. It also carries 0.17.1 and 0.18.0, which were never published on their own.
- Updates check where a version was built. Before an update, the proxy installs the version into a throwaway folder without scripts and runs `npm audit signatures`. It then checks that the verified provenance names this repository's `release.yml` at the version's tag, signed by GitHub Actions. Automatic updates install only a version that passes. **Update now**, the tray and `flex-patchbay update` still install one that does not, after a warning, and `proxy.log` records that it went ahead as asked. **Status** shows the result under the version: built by this repository's release workflow, no provenance, provenance from another repository, workflow or tag, or not checked yet. A check that could not run is tried again at the next update check.
- An update that leaves the proxy stopped is no longer silent. If even the version you had does not start again, the update process writes the stop to `update-state.json` and shows a system notification with the command that fixes it: a balloon on Windows, `osascript` on macOS, and `notify-send` on Linux when it is installed. `flex-patchbay status` prints the same while no proxy runs. The next proxy, however it starts, shows the notice on **Status** until you dismiss it. When the page's own update watch gives up after 6 minutes, it names the exact command, `npm i -g flex-patchbay@<the version you had>`.
- **Status** words the end of the 72-hour wait from the date the proxy sends, and every text that names the wait takes its hours from the proxy.
- CI installs the packed package on Ubuntu and macOS, starts it with an isolated settings folder and port, and runs `status`, `update` and `stop`, so a release is tried beyond Windows before it ships.

### Fixed

- A saved key reaches only the hosts it was saved for. Before, a provider override that moved a preset's base URL kept that preset's key. A `{VARIABLE}` placeholder in a custom base URL could put any stored key into a URL. A custom provider could name any key, or any environment variable such as `GITHUB_TOKEN`, and send it to its own host. Now saving a key on **Providers** binds it to the host of every provider that names it, by a SHA-256 digest of the value kept in the encrypted vault. A provider whose host the key was not saved for is not ready, and no request, Check, model list or route leaves for that host. The key field shows `Saved for <host>`, and a moved provider says which hosts the key was saved for, until you save it again there. Keys saved before this version are bound once, at its first start, to the providers they served then.

## [0.18.0] - 2026-12-13

### Added

- flex-patchbay learns of new versions on its own. A global install runs `npm view flex-patchbay` against the registry in your npm config at start and once a day, and the **Proxy** card on **Status** shows the version you run, the newest one and how old it is, with a link to its release notes. Nothing else leaves the machine, and a registry that does not answer leaves the last known state alone with one line in `proxy.log`. The **Check for updates** switch turns the check off, and `FLEX_PATCHBAY_UPDATE_CHECK=off` turns it off where the proxy runs, whatever the switch says.
- Update in one click. **Update to X.Y.Z** on **Status**, the same item in the Windows tray, or `flex-patchbay update` installs the newest version at once: that exact version, with `npm install -g flex-patchbay@X.Y.Z --ignore-scripts`, so no install script of the package or a dependency runs. The proxy first waits until no harness request is in flight, then hands its port and the open settings pages to a small update process and stops, because Windows keeps a running proxy's files in use. The update process installs, starts the new proxy, and checks within 30 seconds that it answers and runs the version installed. The page reloads on the new version, still signed in. When the registry does not answer the click, nothing is installed and the proxy keeps running.
- Rollback. When the install fails or the new version does not start, the update process installs the version you had and starts it again, still with the open pages signed in. **Status** says which version failed, every step is in `proxy.log`, and `update-state.json` in the settings folder remembers that version so automatic updates skip it.
- Automatic updates, off until you turn them on: once from a banner on the settings page, which never returns after an answer, or with the **Automatic updates** switch on **Status**, or with `flex-patchbay update auto on` (`off` turns them off). A version then installs on its own 72 hours after it is published, so a broken release is usually withdrawn first, and never across a major version. The choices live in `choices.json` beside the shortcut offer.
- What never updates itself: an `npx` run, a checkout and an `npm link`, which **Status** now tells apart and explains, since npm would replace them with a published copy, and a proxy started with `--foreground`, which shows new versions without installing them. Start with the system and the app shortcut keep working from an `npm link`. The proxy never installs an older version, a deprecated one or a prerelease.

## [0.17.1] - 2026-12-13

### Fixed

- **Start with the system** on Windows now starts the proxy at logon when it was turned on from a proxy that the Claude desktop app started. That app is an MSIX package, and Windows keeps the registry writes of its child processes in the app's private copy, which logon never reads. The page and the tray still showed **on**, but Windows never ran the entry. The Run entry is now read, written and removed through WMI (`StdRegProv` on the user's own hive), which reaches the real registry from inside or outside a package. Turning it on also creates the Run key when a fresh profile has none. A proxy turned on this way before 0.17.1 needs **Start with the system** switched off and on again.

## [0.17.0] - 2026-12-11

### Added

- Restart the proxy from the Windows tray (**Restart**) or from the **Proxy** card on **Status**, without a terminal. The running proxy frees its port, starts a new one from the installed files, so a new version or a rebuilt `npm link` checkout loads, and ends once the new one answers. When the new one fails, the old one takes the port back and keeps running. A proxy started with `--foreground` keeps restarting with Ctrl+C. The page asks before it restarts, waits for the new process, then reloads, still signed in: the old proxy hands its page sessions to the new one over the IPC channel between the two processes.
- Saving a provider's key, removing it, or changing the provider ends that provider's cooldowns, so a fixed key or model is tried on the next request instead of after a rest of up to a day. Each cooldown on **Status** has a button that ends it.
- NVIDIA Nemotron 3.5 Super VL and Lightning are now the preferred NVIDIA models. The NIM preset tries `nvidia/nemotron-3.5-super-vl-120b-a12b` first, then 3 Ultra, then `nvidia/nemotron-3.5-lightning-30b-a3b`, ahead of Kimi, MiniMax and Bolt; OpenRouter offers the free copies of the same three in that order. NVIDIA reports Super VL above 3 Ultra on SWE-bench Pro, and it answered an agent-sized tool call in 1.3 s against Ultra's 2.4 s. The three examples use Super VL, and the Claude Code example falls back to Lightning instead of Bolt. A model list you saved for NIM or OpenRouter keeps its own order. Nemotron 4 is announced for 2027 and is not available yet.
- An app shortcut, so flex-patchbay is found in system search like any app. `flex-patchbay shortcut on`, or the new **App shortcut** switch on **Status**, adds `flex-patchbay.lnk` with the flex-patchbay icon to the Windows Start menu (per user, no admin, no console window), an app to `~/Applications` on macOS, or a desktop entry and its icon to the app menu on Linux. A click starts the proxy in the background when it is not running and opens the settings page. `shortcut off` removes everything it wrote, and `flex-patchbay status` shows the state. It needs a global install, like Start with the system, and nothing is written at install time. Tried on Windows 11; the macOS and Linux files follow each system's documentation.
- The app shortcut also goes on the desktop, so flex-patchbay opens with a double-click and nobody has to remember a command. `shortcut on` and the **App shortcut** switch write it beside the Start menu one on Windows (in the Desktop folder Windows names, a OneDrive Desktop included) and beside the app menu entry on Linux (the folder `xdg-user-dir DESKTOP` names, marked trusted where `gio` is present); `shortcut off` removes both. A desktop that cannot be written keeps the other shortcut and says what failed. macOS keeps Applications only.
- The first time the settings page opens on a global install, it offers **Create shortcuts** or **Not now**. The answer is kept per user in `choices.json` in the settings folder, so the offer never returns; a shortcut switched on or off from **Status** or the command line answers it too. Nothing is created at install time.
- The shortcut, the tray's **Open settings** and `flex-patchbay` open the page signed in, in a window of its own with no address bar, when the default browser is Chrome, Edge, Brave or Vivaldi; other browsers get a tab, as before. When the installed page lands on the sign-in screen, it says to come back through the shortcut or the tray.
- The Windows tray shows the flex-patchbay app icon instead of the old drawn mark.
- The settings page can be installed as an app from Chrome or Edge, with its own window and icon. When the proxy is not running, the installed page shows how to start it instead of a connection error; its service worker stores only that page, never a setting, key or proxy answer.

### Fixed

- The one-time link that opens the settings page no longer appears in any process's command line, where another user of the computer could read it (`/proc`, `ps`). It goes into an owner-only file in the settings folder (`launch/`), the browser opens that file, and the file sends it on; leftover files older than the link's 2 minutes are swept on the next open. The proxy accepts that one entry from the file, a top-level page visit with a valid link, and still refuses every other request from another site, a guessed link included.
- The settings page now opens only from `flex-patchbay` or the tray's **Open settings**, and an address typed by hand or a bookmark shows how to get in. Before, any program on the computer that reached `127.0.0.1:4180`, another Windows account, WSL or a container included, could read the access token from `/api/session`. With it, that program could use the saved keys through the proxy, change the settings, and even point a provider at another host to receive its key. Now no route hands out the token. The command line reads it from your own encrypted vault, which only your user can open, and sends it only to a proxy that first proves it holds the same token, so a program another user starts on the port first never receives it. The page gets a link that works once and within 2 minutes, which the proxy turns into an HttpOnly, SameSite=Strict cookie that lasts until the proxy stops, 12 hours unused or 7 days. Harnesses keep working with the files Connect already wrote, and `flex-patchbay` still recognizes and restarts a proxy from 0.16.0. A port held by another user's flex-patchbay now reads as that, with a fix, instead of as this user's proxy. A program that runs as your own user can still open your vault.

## [0.16.0] - 2026-11-28

### Added

- The **Providers** screen puts one subject in each panel. Every row shows the same three columns: whether it is ready (**Key saved**, **No key**, **Active**, **Inactive**), paid use on paid rows (**Enable paid use** or **Paid use allowed**), and one action of the same size (**Set key**, **Change key**, or **Manage** for Ollama). The key panel holds only the key; the paid use panel holds a switch, the daily cap and its save, with a note when no key is saved yet; **Manage** holds the Ollama note with Activate, Update models and Deactivate. One panel opens at a time, and a button keeps its label while only its chevron turns. The tier badge left the rows, since the group heading names the tier, and the provider id moved under the name, so every row has the same height.
- The light theme has a surface hierarchy: the sidebar, the page and the cards each sit one step apart, and a field is the brightest surface, so it never reads as disabled. Before, the page and the cards shared one tone.
- **Advanced routes** on **Routes** is a card like the rest of the page, with the same title and a turning chevron instead of the browser's triangle, and its routes sit inset inside it.

### Fixed

- On a phone, the menu showed only the first three screens; **Status** and **About** sat past the edge behind a sideways scroll. The menu is now a five-column tab bar with every screen in view, and the logo and name share one row.

## [0.15.0] - 2026-11-28

### Added

- OpenAI models now answer Claude Code's tool turns. The `openai` preset speaks the OpenAI Responses API (`/v1/responses`) instead of Chat Completions, where both `gpt-6.2-sol` and `gpt-6.2-astra` refused tools together with reasoning, so every agent turn picked on OpenAI fell to the next provider of the **Any model** list. Text, tool calls streamed in pieces, tool results, images, the effort and the output limit cross both ways, and HTTP and stream errors still rest the provider the same way, "no credit" included. Each turn reasons afresh, since no reasoning is carried between turns, and Claude Code does not show OpenAI's reasoning summary. A custom provider can pick **OpenAI Responses** as its protocol. Azure OpenAI stays on Chat Completions.

## [0.14.1] - 2026-11-28

### Fixed

- A provider out of credit now reads "no credit" on **Status**, and the whole provider rests 5 minutes. Before, OpenAI's 429 "You have no credits remaining" read as a rate limit and rested only that model for 1 minute, and Anthropic's 400 "Your credit balance is too low" read as a refused request and rested nothing, so each request tried them again. A 402 no longer reads as a rejected key. When every provider of a route fails and one was out of credit, the harness now gets 502 instead of a 429 that invited it to retry. Gemini's ordinary 429, worded "You exceeded your current quota", stays a rate limit.
- **Status** shows the recent requests first, above the providers cooling down and the proxy card, and the request list scrolls inside its own box instead of growing the page with **Show more**.

## [0.14.0] - 2026-11-28

### Added

- The harness pickers list the models of every provider that can answer, paid ones included. Claude Code's `/model`, OpenCode, Codex, Hermes and `/v1/models` now offer each model of a free provider with its key and of a paid provider whose key is saved and whose paid use you allowed, named `<provider>/<model>`. Each label ends in `free` or `paid`, such as `gpt-6.2-sol · OpenAI (ChatGPT) · paid`, and a paid model's description says it bills your key. The models follow the order of the **Any model** list, so placing paid providers first or last there moves them in the pickers too; providers outside the list come after it. A picked paid model goes to its provider first and then down the Any model list, as a free one does. The Harnesses screen groups them under **Paid models** next to Routes and Free models. A paid provider whose paid use is off stays out of the list, since a saved key alone does not allow spending.

## [0.13.0] - 2026-11-28

### Added

- The settings page has an About screen, the last item of the menu, pinned to its bottom on wide screens. It says what flex-patchbay does in the README's own sentence, links to the project on GitHub, shows the version, and plays the logo as an animation: the robot moves its cable from one model jack to the next, and the plugged jack pulses. With reduced motion turned on in the system, the logo stands still. The version left the menu for this screen.
- The settings page carries the logo. The menu shows it above the name, with "flex" in the robot's blue, and the browser tab shows the favicon. The logo is drawn by the page itself, so its colors follow the theme: softened on dark backgrounds, with no pure white.
- A light and dark switch in the page header, next to the language switch. The page follows the system theme until you pick one, and then keeps your pick. On the dark theme, cards now sit one step lighter than the menu, so page, menu and cards read as three layers.
- The READMEs open with the animated robot, in a light and a dark version that GitHub picks by theme. `npm run logo:animated` renders both from the page's logo component, so the two never drift. The READMEs also gained npm downloads and CI badges, an Author section, and a closing Disclaimer: an experimental project for study, offered as is, with no affiliation with the harness and provider makers.
- The demo recording comes in two languages: `flex-patchbay-demo.en.gif` in the English README and `flex-patchbay-demo.pt-BR.gif` in the Portuguese one, with the same footage and captions in each language. It now shows a named route with its own fallback chain, the model picked in `/model`, the usage billed to NVIDIA instead of Anthropic, the Status page, the About screen and the page in Portuguese. It replaces `flex-patchbay-demo.gif`, whose captions were in English only.
- `package.json` names the repository, the homepage and the issue tracker, and the author with a contact address, so npmjs.com links back to GitHub and resolves the README's images.

## [0.12.4] - 2026-11-28

### Fixed

- The CLI test that starts the server in the foreground no longer fails at random on Linux. It removed its settings folder right after `kill`, while the server could still be writing there, and the removal failed with `ENOTEMPTY`. It now waits for the process to exit first.

## [0.12.3] - 2026-11-28

### Fixed

- Keys saved through the settings page now stay readable by their owner alone on Windows in every folder. In a folder that passes no permissions down, Windows gave the new `.env`, `secrets.json` or `secrets.enc` explicit entries for SYSTEM and the logon session, and `icacls /inheritance:r` kept them. The same `icacls` call now also removes SYSTEM, Administrators and the logon session.
- The Windows autostart, the tray and the file permission calls build their `System32` paths the Windows way on every host. On Linux and macOS, `path.join` had produced `C:\Windows/System32/reg.exe`, and the CI tests failed there.
- A failed check now stops a push before it reaches GitHub. `npm run check` runs `lint:ci`, `test` and `build` in the order CI runs them, and the versioned `.githooks/pre-push` hook runs it before every push. `npm install` turns the hook on through `prepare`, with no new dependency. CI now also runs on macOS.

## [0.12.2] - 2026-11-28

### Fixed

- The READMEs show the proxy at work. A 50-second recording, under the diagram, follows one setup with Claude Code: keys saved, the chain in order, Connect, a model picked in `/model`, and **Status** naming the provider that answered. Its captions are in English, and the access token is blurred. The file is `assets/demo/flex-patchbay-demo.gif`.
- The READMEs say whose terms apply. A new section before **Security** states that flex-patchbay connects harnesses to models to test how they work together, that you use your own keys under each provider's terms, and that fallback does not change what a provider allows. The provider notes stay the place for each provider's terms, with their sources.

## [0.12.1] - 2026-11-28

### Added

- A logo. A friendly robot patches a cable from its head into a patchbay of four model jacks, each marked with a generic shape. The files live in `assets/logo/`: the symbol and app icon as SVG, with light and dark versions, PNGs from 16 to 512 px, a `favicon.ico`, and the name lockups. `assets/logo/README.md` says which file is for what. The English and Portuguese READMEs show the icon above the title.

### Fixed

- The documentation is easier to read. Reference tables, config samples and error tables sit in collapsed blocks under headings that stay in view, so every link to a heading still lands. Both READMEs open with a diagram of the harness, the proxy and the fallback chain, and `providers.md` gives each provider its own block, keeping the old anchors. The Portuguese README had fallen behind: it now names OpenCode, lists the account-quota row, the current paid presets and the embedding models, and its accented headings have ASCII anchors such as `#comeco-rapido`. `providers.md` said twelve presets where the code has fifteen. No command, path or number changed.

## [0.12.0] - 2026-11-28

### Added

- An OpenCode card on **Harnesses**. Connect writes a `flex-patchbay` provider in OpenCode's V2 format into `~/.config/opencode/opencode.json` or `opencode.jsonc` (`OPENCODE_CONFIG` names another file). The provider lists every model the proxy offers, each with tools on, and the model you pick becomes OpenCode's default as `flex-patchbay/<model>`. Comments and spacing elsewhere in the file stay as they were, and Disconnect gives the file back byte for byte. The proxy keeps the model list up to date like it does for Claude Code. Not run yet with a real OpenCode.
- A used-up account quota rests the whole provider. A 429 with no requests left and a reset more than 2 minutes away, or OpenRouter's `free-models-per-day` message, rests every model of that provider until the reset, 1 hour when none is given, up to one day. Before, the proxy tried each free model of OpenRouter in turn after the daily cap ran out, and each one answered 429.
- OpenRouter's free models come from OpenRouter. When you save or test the key, the proxy reads OpenRouter's model list and keeps every `:free` model at zero price that supports tools. The preset's models stay first, a free model no longer listed is dropped, and a new one joins at the end, longest context first. `google/gemma-4-31b-it:free` stays out, after it failed every try on 2026-11-27.
- NVIDIA NIM offers Kimi K3.1 Pro (`moonshotai/kimi-k3.1-pro`) and MiniMax M3.1 Flash (`minimaxai/minimax-m3.1-flash`), after Nemotron Ultra. Not checked live yet with a tool call.
- Three paid presets, off until you allow paid use: **DeepSeek** (`deepseek-flash`, `deepseek-v4-pro`) and **Moonshot (Kimi)** (`kimi-k3.1-pro`, `kimi-k3.1-pro-highspeed`) through their Anthropic-compatible endpoints, which carry reasoning back as thinking blocks, and **xAI (Grok)** (`grok-4.7`, `grok-4.3`) through Chat Completions, which never receives `stop`. None has been run live yet.

### Fixed

- A harness connected through another folder no longer takes the originals of a different file. The record of the values from before Connect is now kept per file, so Connect and Disconnect on a `HERMES_HOME`, `CLAUDE_CONFIG_DIR` or `OPENCODE_CONFIG` each restore their own file. A record saved by an older version belongs to the harness's default file only.
- Ollama's embedding models, such as `nomic-embed-text`, no longer reach the pickers or the **Any model** list. Activate and **Update models** ask Ollama's `/api/show` for each model and keep those that chat; a model whose capabilities cannot be read stays.

## [0.11.0] - 2026-11-28

### Added

- Ollama runs as a local provider that needs no key. On **Providers**, **Activate** reads the models you installed from Ollama's `/v1/models`, saves them in the order Ollama lists them, and puts Ollama at the end of the **Any model** list; **Update models** reads them again and leaves that list as you left it; **Deactivate** switches it off. The proxy sends no authorization header to a provider without a key, and offers its models to the harness pickers as `ollama/<model>`. A local model on a CPU reads the whole prompt before it answers, so the proxy waits up to 600 seconds for its first byte. The card notes that coding agents need a context of 32k tokens or more. Checked live: Claude Code with `qwen3.5:4b-q4_K_M` read a file through the proxy and answered, in about 11 minutes on a Ryzen 5 8600G without a GPU; Claude Code itself gives up after 300 seconds, so on a CPU only some turns finish in time.
- On **Routes**, a local provider that is not activated shows **Not active**, with a pointer to **Activate**, instead of asking for a key it does not have.

### Fixed

- A model that hangs gives way sooner. The proxy now waits 60 seconds, not 120, for the first byte from a provider with a key, and an entry that times out rests 5 minutes instead of 30 seconds, so the next request does not wait on it again. On 2026-11-27 every free model that answered sent its first byte within 10 seconds, even for a prompt of about 14,000 tokens.
- **Providers** says "1 model" for a provider with one model.

### Removed

- The Groq preset. Its free organization allows 8,000 tokens a minute for every chat model, less than one Claude Code or Codex turn, so Groq refused every agent request with 413. A settings file that still names `groq` keeps loading: the proxy leaves Groq out of its routes and writes the file without it on the next save. A `groq` you defined in full, with its own key variable, stays as a custom provider.
- Five free preset models that did not answer an agent-sized request with a tool call, measured on 2026-11-27: NVIDIA NIM `z-ai/glm-5.3-flash` (no answer for 128 seconds or more), OpenRouter `google/gemma-4-31b-it:free` and Z.ai `glm-4.6v-flash` (429 on every try), Google `gemini-3.8-flash` (5 of 7 tries failed with 503 or no answer), and Cloudflare `granite-4.0-h-micro` (tool arguments arrived as text inside text). Cloudflare's `glm-4.7-flash` stays and was the fastest free model in the run.

## [0.10.0] - 2026-11-26

### Added

- Harnesses see the proxy's models in their own pickers. `/v1/models` lists the route names, `auto`, and each model of a free provider whose key is saved, named `<provider>/<model>` (for example `groq/openai/gpt-oss-20b`). A request that names one goes to that provider and model first, then down the **Any model** list. On the **Harnesses** screen, the model choice is split into **Routes** and **Free models**. Checked live: `nvidia-nim/nvidia/nemotron-3-ultra-550b-a55b` asked from Codex was answered by that model.
- Claude Code learns those names. Connect adds one `modelPicker` row per offered model to `~/.claude/settings.json`, each with `behavesAs: "claude-sonnet-4-6"`, so `/model` lists the routes and free models and Claude Code 2.1.283 no longer prints that a route "isn't described by this version's model catalog". Rows you wrote stay first, a row of yours for the same model wins, and Disconnect removes only the rows Connect added, including after rows you added by hand. Rows need Claude Code 2.1.257 or later.
- Connected harnesses stay up to date by themselves. After every save of a key, a provider or the routes, and each time the proxy starts, the proxy rewrites a harness file that points to it with its token but was written for other routes or by an older version, and logs a `harness.refresh` line. A Codex profile written before 0.7.0, without `web_search = "disabled"`, is fixed the same way. The new **Out of date** state, with **Apply again**, shows only when that rewrite could not happen.
- Saving the key of a free provider puts that provider at the end of the **Any model** list on **Automatic (best)** when it is not there yet, and creates the list when there is no route. Paid providers and providers you removed stay as you left them.
- Z.ai as a free preset (`zai`): GLM-4.7-Flash, GLM-4.5-Flash and GLM-4.6V-Flash, with `ZAI_API_KEY`. A new account and key need no card. The provider notes give its terms, data use and the US Entity List listing of Zhipu AI. The exact model ids await a live run.
- Three paid presets, off until you allow paid use: **Google AI Studio (paid)** (`google-paid`, Gemini 4 Neon, Carbon, Argon and 3.1 Pro on the same `GEMINI_API_KEY`), **OpenAI (ChatGPT)** (`openai`, `gpt-6.2-sol` and `gpt-6.2-astra` through the API, not a ChatGPT subscription) and **Microsoft Azure OpenAI** (`azure-openai`, your resource's v1 route, `AZURE_OPENAI_RESOURCE` next to the key). OpenAI and Azure receive the output limit as `max_completion_tokens`. None of the three has been run live yet.
- The **Providers** screen filters by **Free**, **Paid** and **All**, with a count on each; **All** shows the free providers first and the paid ones below, each in alphabetical order. A small badge with the provider's initials and its own color stands before each name on **Providers** and on the **Any model** list, instead of a logo, which is a trademark. The **What Connect writes** preview scrolls inside a box of fixed height.

## [0.9.2] - 2026-11-26

### Fixed

- Hermes Connect and Disconnect no longer rewrite the whole `config.yaml`. On a 2,051-line file, Connect used to change about 850 lines of comment spacing and indentation; it now changes the lines it owns and nothing else, and Disconnect gives the file back byte for byte, CRLF and a byte order mark included. A value it replaces keeps its quotes, a key it adds goes at the end of its block with its neighbours' indentation, and an edit that would leave invalid YAML is never written. A file whose `model` or `providers` entry uses a YAML alias on a key Connect writes is refused with the reason.
- Hermes now shows the connection as **Flex Patchbay**. Connect writes a named provider, `providers.flex-patchbay`, and selects it with `model.provider: custom:flex-patchbay`, so the Hermes model picker lists the routes under that name and `/model custom:flex-patchbay:<route>` switches routes. A file connected by 0.9.1 or earlier shows **Points to another address** on the **Harnesses** screen; one Connect moves it to the new form and puts `model.base_url` and `model.api_key` back to what they were before.
- The **Status** screen lists requests the proxy refuses before it picks a provider: a body that is not JSON or that the proxy cannot read, with the model when the body names one, and a request to a conversation path with a missing or wrong access token. A request refused because it came from another web page is still left out, so no page can push real rows off the list.

## [0.9.1] - 2026-11-26

### Fixed

- Claude Code 2.1.283 works through the proxy again. From its second request on, it sends a `system` message inside `messages`, which the Anthropic Messages reference allows, and the proxy answered every such request with "400 messages[1].role must be user or assistant" before trying a provider. The message now reaches the provider where Claude Code put it: as a `system` message to Anthropic, and as a `system` chat message to OpenAI-compatible providers, while the top-level system prompt stays the same between turns. NVIDIA NIM's Nemotron accepted it in a live run. A `system` message with anything but text is still refused.

## [0.9.0] - 2026-11-26

### Added

- The proxy runs as a background service. `flex-patchbay` with no command starts it hidden, opens the settings page and gives the terminal back, so the terminal and the browser can be closed while harnesses keep using the proxy. Run it again and it opens the page of the proxy already running; if that proxy is another version, it stops it and starts the installed one. A proxy started by hand before 0.9.0 is never ended by the command: it says which version answers and asks you to stop it with Ctrl+C. New commands: `status`, `stop` (exits 0 when nothing runs), `autostart on` and `autostart off`, and `--foreground` for the old behavior. The running proxy writes `proxy.pid` and `proxy.log` to the settings folder; the log keeps one previous copy past 1 MB and masks every saved key and the access token.
- **Start with the system**, from `flex-patchbay autostart on` or the switch on the **Status** screen, which also shows the version, the process and since when the proxy runs. It needs a global install (`npm i -g flex-patchbay`), because the npx cache can be cleared; from npx the screen shows the install command. On Windows it writes a per-user `Run` entry that starts Node through `conhost.exe --headless`, so no window opens at logon. On macOS it writes a LaunchAgent and on Linux a systemd user unit; those two are written as their systems document them and have not been tried on a real machine yet.
- A tray icon on Windows while the proxy runs, with **Open settings**, **Status**, **Start with Windows** and **Quit**. **Quit** does what `flex-patchbay stop` does. It is a PowerShell script, so the package gained no dependency.

## [0.8.0] - 2026-11-26

### Added

- A simpler **Routes** screen. The **Any model** list holds your providers in priority order: move them up or down, add or remove one, and leave each on **Automatic (best)** or pick one of its models. With no route at all, the page proposes every free provider with a key, plus the paid ones you allowed, and writes nothing until **Save routes**. Routes for one model name moved to a collapsed **Advanced routes** section. An entry on Automatic is saved without `model`, and the proxy tries the provider's preset models best first, so a model that is retired or out of quota moves on to the provider's next model before the next provider; a rejected key still skips the whole provider. When a `*` route exists, `/v1/models` lists `auto` and the **Harnesses** screen offers it, so Codex and Hermes, which ask for one model name, can use the **Any model** list.

### Fixed

- A paid provider's daily cap counts one request once per provider, however many of its models or retries the request takes, and an entry resting after a failure spends none. Before, a chain with two models of one paid provider could spend two units on one request.
- A route entry with no model on a provider that lists no models is refused when the settings load, instead of being dropped from the chain without a trace.

## [0.7.1] - 2026-11-26

### Fixed

- The **Test** button no longer runs a model to check a key, and no longer calls a good key unreachable. NVIDIA NIM was checked with a 1-token completion on its first model, a 550B model whose free queue could pass the 20-second limit, and any timeout read "The provider could not be reached". Now every provider with a model list is checked by that list: with the key, then without it. A list that refuses the anonymous request proves the key in two requests. A public list, as NVIDIA's is, gets an empty chat request naming a listed model, with and without the key, which no model runs: 401 or 403 means a wrong key, and a body error only with the key means a good one. When the provider answers the same either way, the page says "The key could not be checked". A check that runs out of time says "The provider took too long to answer" and sends nothing more. Configured models are marked available or not listed from the provider's own list.

## [0.7.0] - 2026-11-22

### Added

- `README.md` and its Portuguese version `README.pt-BR.md` cover the quick start, the command-line options, how fallback and cooldowns work, the proxy's paths and protocols, the settings folder on each system, how keys are kept, what is out of scope, and the local development commands.
- One guide per harness in `docs/guides/`: Claude Code, Codex and Hermes Agent. Each lists what Connect writes and where, the variable that moves the harness's folder, what Disconnect restores, and a table of errors with their fixes. The Codex guide records the live check with Codex 0.171.0.
- `docs/guides/providers.md` gives the free-tier limits and the data-use terms of the eight presets, read on each provider's own pages on 2026-11-22, with a source link per fact and "unverified" where no official page confirmed it. It warns that NVIDIA's trial terms and Google's free tier use what you send to improve their models.
- Three example settings in `examples/`: Hermes with Claude, Claude Code with Nemotron, and Codex with Mistral. A test loads each through the real settings loader and checks that every provider and model exists in the presets, that each paid provider is allowed under a daily cap, and that each chain ends on a free provider.
- The package is MIT licensed and ships the guides, the examples, both READMEs and this changelog. `prepublishOnly` runs the CI lint, the tests and the build before `npm publish`.

### Fixed

- Codex turns through the proxy no longer fail at once. Codex 0.171 sends a hosted `web_search` tool by default, which the providers behind the proxy cannot run, so the proxy refused every request. Connect now writes `web_search = "disabled"` into the `flex-patchbay` profile; a profile connected before this release needs **Apply again**.

## [0.6.0] - 2026-11-22

### Added

- The proxy refuses requests that do not come from this machine's harnesses or from its own settings page. A `Host` other than the loopback address, an `Origin` or `Sec-Fetch-Site` from another site, or a missing access token gets 401 or 403 in the caller's own envelope, and no response carries a CORS header. The token is 32 random bytes created on the first start. Harnesses send it as `Authorization: Bearer` or `x-api-key`, and the page sends it as `x-flex-patchbay-token` after reading it from `GET /api/session`. Connect writes it into Claude Code, Codex (as `http_headers` in the provider block) and Hermes. The Harnesses screen marks a file written with the old placeholder as "Old access token" and copies the token for any other harness. `npm run dev:web` forwards its own page's Origin and nothing else.
- Keys are never shown whole. The settings API returns `••••` plus the last four characters for a key of 12 or more characters, and only "set" for a shorter one. It also says where each key lives: the process environment, the encrypted vault or `.env`. Harness previews mask the token the same way. `/api/status` redacts every known key from its details and caps each detail at 2,000 characters.
- Keys the page saves are encrypted at rest. A 32-byte key in the system keychain (Windows Credential Manager, macOS Keychain or Linux Secret Service, through `@napi-rs/keyring`) opens `secrets.enc`, an AES-256-GCM file in the settings folder that also holds the access token and the record of harness values from before Connect. Saving a key moves it out of `.env`, and a variable set in the process environment still wins. Without a keychain, keys stay in `.env` and the rest goes to `secrets.json`, both written readable only by the user (mode 0600, or an `icacls` grant to the user's SID on Windows), and the Providers screen says so.
- Paid providers answer only after their settings set `allowPaid`, and `dailyRequestCap` limits the requests any provider receives per local day. The count lives in `usage.json`, so it survives a restart, and a request whose count cannot be saved skips the provider instead of passing the cap. The Providers screen sets both for each paid provider and labels an allowed one "Paid, allowed".
- When every provider of a route fails, the error names each entry with its reason, including the entries skipped for a missing key, a cooldown, a paid opt-in or a daily cap. The same text reaches a stream that already started. The answer is 429 only when every provider tried was rate limited, 503 when no entry could be tried, and 502 otherwise.
- An upstream request ends after 120 seconds without response headers, or 120 seconds without a chunk, and the route moves to its next entry without retrying the same one. A harness that disconnects cancels the upstream request, including while the proxy holds the HTTP status before the first content.

### Fixed

- A Chat Completions stream that fails after content now ends with the error chunk, a usage chunk and `[DONE]`, so Hermes sees the stream finish.

## [0.5.0] - 2026-11-22

### Added

- The proxy serves `/v1/messages`, `/v1/messages/count_tokens`, `/v1/chat/completions`, `/v1/responses` and `/v1/models` on `127.0.0.1`. Settings are read on every request, so a hand edit of `.env` or `settings.json` applies at once. Errors use each protocol's own envelope: 400 for a bad body, 404 for a model without a route, 429 with `retry-after` while the route cools down, 503 for a missing key or invalid settings (with `x-should-retry: false`), and 502 when the chain fails. A stream picks its HTTP status at the first content or failure, holding back leading pings for up to 45 seconds. `/v1/models` lists the route names in one body that both the Anthropic and the OpenAI clients accept.
- `npx flex-patchbay` starts the server on port 4180 and opens the settings page. `--port` or `FLEX_PATCHBAY_PORT` changes the port, `--no-open` skips the browser, and a port in use exits with code 1 and the fix. The settings API under `/api` answers in a `{ ok, meta, data }` envelope with RFC 9457 problem details, writes only the variables a provider declares, takes key values in the body only, and reports a key as set or not, never its value. The old `loadSettings` and `loadUserSettings` are gone, and the provider smoke script uses the settings service.
- The settings page, in English with a switch to Portuguese (pt-BR), in light and dark themes that follow the system. The Providers screen pastes a key into a password field, tests it before saving, saves it to `.env` and removes it. It also adds and removes custom providers, refusing an id a preset already uses.
- The Routes screen edits the fallback chain of each model name: reorder entries, add and remove entries and routes, and save the whole list at once. It marks entries whose provider has no key and checks names and chains before saving.
- The Harnesses screen connects Claude Code (the `env` block of `settings.json`), Codex (a marked `[model_providers.flex-patchbay]` block in `config.toml` plus the `flex-patchbay` profile) and Hermes (`model:` in `config.yaml`, edited with comments kept) to the proxy, after a preview of what will be written. The first Connect keeps a `.flex-patchbay.bak` copy of the file. Disconnect puts back the values from before the first Connect, leaves alone a value changed by hand, and keeps the file's byte order mark, line endings and indentation. `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `HERMES_HOME` are honored.
- The Status screen lists the last 100 requests with the provider that answered, each failed attempt and its reason, the result and the duration, plus the providers cooling down. It refreshes every 2 seconds. Requests refused before the chain, such as a model without a route, appear too.

### Fixed

- A `.env` file saved with a UTF-8 byte order mark, as Windows Notepad does, no longer hides its first key from the key store.

## [0.4.0] - 2026-11-21

### Added

- A fallback engine that tries each entry of a route in order under the fallback policy. Before every attempt it checks the provider's cooldown again, so a rejected key stops the rest of that provider's entries in the same chain. Retries stop once the first content byte reaches the harness. Until then the opening `message_start` is held, so an upstream error right after it still moves to the next entry. The proxy sends its own `ping` events while it waits, and they do not count as content.
- Inbound Anthropic Messages for Claude Code: requests, streamed and complete responses, and token counting translate to and from the canonical model. A route to Anthropic counts tokens natively. Any other route, or a failed native count, gets a deterministic estimate documented in `docs/wire-contracts.md`. The `thinking` field is honored. Anthropic server tools return a clear unsupported-feature error.
- Inbound OpenAI Chat Completions for Hermes and compatible harnesses. Every stream ends with a usage chunk and `[DONE]`, and reasoning comes back as `reasoning_content`. The parser accepts the shapes these harnesses send: text-part arrays for system and tool content, empty tool arguments, and images as `data:` URLs.
- Inbound OpenAI Responses for Codex. Each tool call arrives complete in `response.output_item.done`, and every stream ends with `response.completed`. Namespace tools map both ways through the `namespace` field. Parallel tool calls reach the upstream as one assistant message. Hosted tools such as `web_search` return a clear unsupported-feature error. A signed Anthropic thinking block travels through `encrypted_content` and is replayed intact on the next turn.
- A settings service that the settings page and the CLI will both use. It reads providers and routes, and writes them with validation and an atomic file swap. The view reports whether each key variable is set, never its value. Keys go through one key store with `get`, `set` and `remove`, so the backend can be swapped later. The first backend is `.env`: it keeps unrelated lines and each rewritten key on its own line, and a value set in the process environment wins over the file.

## [0.3.0] - 2026-11-21

### Added

- Wire contracts for Claude Code, Codex and Hermes, plus the eight provider presets, recorded with request, streaming, error and model-list behavior in `docs/wire-contracts.md`.
- A shared upstream streaming layer with SSE parsing, failure classification and secret redaction, including full short keys and echoed key fragments.
- OpenAI-compatible and Anthropic Messages upstream clients that map canonical conversations, tool calls, reasoning and usage to streaming provider requests and responses. Anthropic redacted thinking survives a tool-use round trip.
- A provider check that validates configured keys, lists available models where supported, and uses a one-token completion where a private model list is unavailable. `npm run smoke:providers` runs the optional live check. The default Groq preset now contains the two supported GPT-OSS models for free and developer tiers.

## [0.2.0] - 2026-11-21

### Added

- A canonical conversation model that every protocol adapter will translate to and from: requests, messages with text, image, reasoning, tool call and tool result parts, responses, usage and stream events. `collectStream` assembles a full response from stream events and returns an error, not an exception, when a tool call carries invalid JSON.
- A provider registry with presets for NVIDIA NIM, OpenRouter, Groq, Mistral, Cerebras, Cloudflare Workers AI, Google AI Studio and Anthropic. Base URLs, key variables and model ids were checked on official docs on 2026-11-21. `settings.json` can override any preset field or add a custom provider. A base URL can read a value from `.env`, as Cloudflare does for the account id.
- Routes in `settings.json` map the model name a harness asks for to an ordered chain of provider and model. An exact name wins over a pattern ending in `*`, the longest pattern wins, and `"*"` catches the rest. Entries without their `.env` values are skipped, and the error names the variables to set.
- A fallback policy that classifies upstream failures and decides the next step. A rate limit cools the provider and model for the time `Retry-After` gives, or 60 seconds. A rejected key or exhausted credit (401, 402, 403) cools the whole provider for 5 minutes. A server or network error retries once, then moves on. A failure after the first streamed byte always stops. When every entry of a chain is cooling down, the request fails at once and names when each one frees.
- Settings validation for `providers` and `routes`: an unknown field, an unknown provider in a chain or an incomplete custom provider returns an error with the file, the key path (such as `routes[1].chain[0].provider`) and the fix.

## [0.1.0] - 2026-11-21

### Added

- Project inception: the vision (an npm package that starts a local proxy and a settings page, connecting any agent harness to any model provider with fallback across free tiers), the declared stack, LF line endings, and a backlog of 7 epics and 32 tasks.
- Package scaffold: one package with `src/server` (CLI and settings logic, compiled by `tsc`) and `src/web` (the settings page, built by Vite). The `flex-patchbay` bin answers `--version` and `--help`. `npm run build`, `npm test` and `npm run lint` run on TypeScript 7, Vitest and Biome. Only `dist/` ships to npm, and the package runs on Node 24.12 or later.
- `npm run bump <type>`, which runs a versioned copy of the kit's bump script in `scripts/bump.mjs`, so a fresh clone can release without restoring the kit.
- A GitHub Actions workflow that runs lint, tests and the build on every push, on Ubuntu and Windows with Node 24 and 26.
- Settings loading from a per-user folder: `%APPDATA%\flex-patchbay` on Windows, `~/Library/Application Support/flex-patchbay` on macOS, `$XDG_CONFIG_HOME/flex-patchbay` or `~/.config/flex-patchbay` on Linux, or the folder `FLEX_PATCHBAY_HOME` names. Keys come from `.env` and options from `settings.json`. A missing file reads as empty settings, and a malformed one returns an error with the file, the line or key, and the fix.
