<!-- prettier-ignore -->
<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/flex-patchbay-animated-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/logo/flex-patchbay-animated.svg">
    <img src="https://cdn.jsdelivr.net/gh/thiagocajadev/flex-patchbay@main/assets/logo/flex-patchbay-animated.svg" alt="The flex-patchbay robot moving its cable from one model to the next" width="440">
  </picture>
  <h1 align="center">flex-patchbay</h1>
  <p align="center">
    A local proxy and settings page that connect any agent harness to any model provider, with fallback across free tiers.<br>
    <a href="README.pt-BR.md">Versão em Português (Brasil)</a>
  </p>
  <a href="https://www.npmjs.com/package/flex-patchbay"><img src="https://img.shields.io/npm/v/flex-patchbay?style=flat-square&logo=npm&color=cb3837" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/flex-patchbay"><img src="https://img.shields.io/npm/dm/flex-patchbay?style=flat-square&logo=npm&color=cb3837" alt="npm downloads per month" /></a>
  <a href="https://github.com/thiagocajadev/flex-patchbay/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/thiagocajadev/flex-patchbay/ci.yml?branch=main&style=flat-square&logo=github&label=CI" alt="CI status" /></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D24.12-brightgreen?style=flat-square&logo=nodedotjs" alt="Node 24.12 or later" /></a>
  <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-7.0-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 7.0" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License: MIT" /></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/changelog-keep%20a%20changelog-f5a623?style=flat-square" alt="Changelog" /></a>
</div>

<br>

flex-patchbay is an npm package that one command starts. It runs a small web server on your machine and opens a settings page. From then on, agent harnesses such as Claude Code, Codex, Hermes and OpenCode send their requests to this proxy, and the proxy passes each one to the model providers you chose.

When a provider fails or reaches its limit, the proxy sends the request to the next one in your list. The harness keeps working, and you reconfigure nothing.

```mermaid
flowchart LR
    H["Harness<br>Claude Code, Codex,<br>Hermes, OpenCode"] -->|"request + access token"| P["flex-patchbay<br>127.0.0.1:4180"]
    P -->|"1st"| A["Provider A"]
    P -.->|"A failed"| B["Provider B"]
    P -.->|"B failed"| C["Provider C"]
```

The recording below follows one setup with Claude Code: save the keys, give a model name its own fallback chain, pick that model in `/model`, and read on **Status** which provider answered. It ends on the About screen and the page in Portuguese.

<img src="assets/demo/flex-patchbay-demo.en.gif" alt="Recording of the Providers and Routes pages, Claude Code picking the nemotron route in /model and answering through NVIDIA NIM, the Status page, the About screen and the page switching to Portuguese" width="100%">

If you want to use it, read from [Quick start](#quick-start) to [Security](#security). If you want to change it, [Development](#development) covers the local setup. Reference tables are in collapsed blocks: click a block's title to open it.

## Fundamental concepts

| Concept | What it is |
| :-- | :-- |
| **Harness** | An agent program that sends requests to a model, such as Claude Code, Codex, Hermes Agent or OpenCode |
| **Provider** | A service that runs models behind an API key, such as NVIDIA NIM, OpenRouter or Anthropic |
| **Route** | A rule that maps the model name a harness asks for to a fallback chain. `*` matches every name, and `claude-*` every name that starts with `claude-` |
| **Fallback chain** | The ordered list of providers a route tries, first to last. An entry on **Automatic** has no model in `settings.json` and takes the provider's preset models, best first |
| **Access token** | A secret the proxy creates and keeps in your user's encrypted vault. Harnesses send it with each request, so other users, other programs and web pages cannot use the proxy |
| **Settings folder** | The folder where flex-patchbay keeps its settings and encrypted keys |

## Quick start

You need Node.js 24.12 or later and an API key from at least one provider. The [provider notes](docs/guides/providers.md) list the free tiers.

1. Start the proxy:

   ```sh
   npx flex-patchbay
   ```

   It starts the proxy in the background on `http://127.0.0.1:4180`, opens the settings page in your browser and gives the terminal back. You can close the terminal and the browser: harnesses reach the proxy until you stop it or log off. See [Background service](#background-service).

2. On **Providers**, paste a key, click **Test**, and save it.
3. On **Routes**, put your providers in order under **Any model**.
   - With no route yet, the page proposes every free provider with a key, plus the paid ones you allowed, each on **Automatic (best)**. It writes nothing until you click **Save routes**.
   - Saving the key of a free provider adds that provider to the end of the list on **Automatic (best)** when it is not there yet. With no route yet, it creates the list.
   - Routes for one model name are under **Advanced routes**.
4. On **Harnesses**, click **Connect** on your harness.
   - Codex and Hermes ask for one model name. Pick `auto` to go down the **Any model** list, or pick a route or one provider model, marked `free` or `paid`.
   - Connect writes the proxy address and the access token into the harness's own settings file, and keeps a copy of that file.
   - From then on, the proxy updates a connected harness by itself when you save keys, providers or routes, and each time it starts.
5. Run the harness as usual. **Status** lists each request, the provider that answered it, and the providers resting after a failure.

Each harness has a guide that shows what Connect writes and how to undo it:

- [Claude Code](docs/guides/claude-code.md)
- [Codex](docs/guides/codex.md)
- [Hermes Agent](docs/guides/hermes.md)
- [OpenCode](docs/guides/opencode.md)

## Examples

Each example is a `settings.json` with a short README. Copy it into your [settings folder](#settings-folder), or build the same route on the **Routes** screen.

| Example | Harness | Chain |
| :-- | :-- | :-- |
| [Hermes with Claude](examples/hermes-claude/README.md) | Hermes Agent | Claude Sonnet, then Claude Haiku, then free Nemotron on OpenRouter |
| [Claude Code with Nemotron](examples/claude-code-nemotron/README.md) | Claude Code | Nemotron Super VL on NVIDIA NIM, then on OpenRouter, then Nemotron Lightning |
| [Codex with Mistral](examples/codex-mistral/README.md) | Codex | Mistral Large, then Mistral Small, then Nemotron on NVIDIA NIM |

## Background service

`flex-patchbay` with no command runs the proxy as a hidden background process and returns.

- Run it again and it opens the settings page of the proxy already running.
- If that proxy is another version, it stops it and starts the installed one.
- It never starts a second proxy for the same settings folder.

```sh
flex-patchbay status   # version, address, process, since when, start with the system, app shortcut
flex-patchbay stop     # stops the proxy; exits 0 when nothing runs
```

The proxy does not restart itself after a crash, and the settings page does not stop it: stopping stays in the command line and the tray.

**Restart** in the tray, or on the **Status** page of a proxy running in the background, starts a new proxy on the same port and ends the old one. It loads a new version, or a new build of a linked checkout (`npm link`), without a terminal. Requests in progress stop, and cooldowns and the **Recent requests** list start empty. An open settings page stays signed in: the old proxy hands its page sessions to the new one over the private channel between the two processes, never in a command line, a variable or a URL. When the new proxy does not start, the old one takes its port back and keeps running, so a restart never leaves the proxy stopped. A proxy started with `--foreground` restarts with Ctrl+C and a new run. Settings and keys need no restart: the proxy reads them on every request.

<details>
<summary><strong>Start with the system</strong>: needs a global install</summary>

Install the package globally, then turn it on from the command line or with the **Start with the system** switch on the **Status** screen:

```sh
npm i -g flex-patchbay
flex-patchbay autostart on
```

It needs a global install because `npx` runs the package from a cache that can be cleared. From `npx`, the proxy runs until you stop it or log off, and the **Status** screen shows the install command.

| System | What `autostart on` writes |
| :-- | :-- |
| Windows | The value `flex-patchbay` under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, with no admin rights. It starts Node through `conhost.exe --headless`, so no window opens at logon |
| macOS | A LaunchAgent, `~/Library/LaunchAgents/dev.flex-patchbay.plist` |
| Linux | A systemd user unit, `~/.config/systemd/user/flex-patchbay.service`, enabled with `systemctl --user` |

The macOS and Linux entries follow what each system documents, but only the Windows entry has been tried on a real machine so far.

</details>

<details>
<summary><strong>App shortcut</strong>: open flex-patchbay from the desktop or system search</summary>

With a global install, add flex-patchbay to the desktop and to the system's app list, so you start it like any other app: double-click the desktop icon, or type its name in Windows search, Spotlight or the app menu. The first time the settings page opens on a global install, it offers this in one click (**Create shortcuts** or **Not now**, asked once). Turn it on later from the command line or with the **App shortcut** switch on the **Status** screen:

```sh
npm i -g flex-patchbay
flex-patchbay shortcut on    # shortcut off removes everything it wrote
```

The shortcut runs `flex-patchbay`: it starts the proxy in the background when it is not running, and opens the settings page signed in. When your default browser is Chrome, Edge, Brave or Vivaldi, the page opens in a window of its own, with no address bar; with any other browser it opens in a tab. The tray's **Open settings** and the `flex-patchbay` command open it the same way. It needs a global install for the same reason as Start with the system. Nothing is written at install time; only `shortcut on` writes it.

| System | What `shortcut on` writes |
| :-- | :-- |
| Windows | `flex-patchbay.lnk` in `%APPDATA%\Microsoft\Windows\Start Menu\Programs` and on your desktop (the folder Windows names, OneDrive included), with no admin rights. It runs Node through `conhost.exe --headless`, so no window opens, and shows the flex-patchbay icon |
| macOS | An app, `~/Applications/flex-patchbay.app`, with the flex-patchbay icon |
| Linux | `~/.local/share/applications/flex-patchbay.desktop` (or under `XDG_DATA_HOME`), and the icon under `icons/hicolor` there, plus a copy on the desktop that `xdg-user-dir DESKTOP` names (`~/Desktop` otherwise), marked trusted where `gio` is present |

A desktop that cannot be written keeps the Start menu or app menu shortcut, and the command or the page says what failed. Run `shortcut on` again after you change `--port` or move Node. As with Start with the system, only the Windows shortcut has been tried on a real machine so far.

</details>

<details>
<summary><strong>Updates</strong>: told on the page, installed in one click, or on their own if you opt in</summary>

A global install learns of new versions on its own. At start and once a day, the proxy runs `npm view flex-patchbay` against the registry in your npm config, and the **Status** screen, the tray and the command line show what it found. Nothing else leaves your machine, and a registry that does not answer leaves the last known state alone.

- **Update now.** **Update to X.Y.Z** on the **Status** screen or in the tray, or `flex-patchbay update`, installs the newest version at once and shows how old it is. It installs that exact version with `npm install -g flex-patchbay@X.Y.Z --ignore-scripts`, so no install script of the package or a dependency runs.
- **Automatic updates** are off until you turn them on, with the one-time banner on the settings page, the **Automatic updates** switch on the **Status** screen, or `flex-patchbay update auto on`. A version then installs on its own 72 hours after it is published, so a broken release is usually withdrawn first. Automatic updates never cross a major version and never try again a version that failed on your machine.
- **Provenance.** Before an update, the proxy checks that npm's provenance for the version names this repository's release workflow at that version's tag, with `npm audit signatures` in a throwaway folder. The **Status** screen shows the result under the version. Automatic updates install only a version that passes. **Update now** installs one that does not after a warning, since you asked for it.
- **The switch.** Before it installs, the proxy waits until no request is in flight. It then hands its port and the open pages to a small update process and stops, because Windows keeps a running program's files in use. The update process installs, starts the new proxy, and checks that it answers within 30 seconds and runs the version it installed. Open settings pages stay signed in. The port is closed for the length of the install, about a minute.
- **Rollback.** When the install fails, or the new version does not start, the update process installs the version you had and starts it again. The **Status** screen says so, and `proxy.log` in the [settings folder](#settings-folder) has every step.
- **Left stopped.** If even the version you had does not start again, no proxy runs. The update process shows a system notification with the command that fixes it (on Linux, when `notify-send` is installed), `flex-patchbay status` prints the same, and the next proxy shows it on the **Status** screen until you dismiss it.
- **What never updates.** An `npx` run, a checkout and an `npm link` stay as they are, since npm would replace them with a published copy; the **Status** screen says why. A proxy started with `--foreground` shows new versions but does not install them. The proxy never installs an older version, a deprecated one or a prerelease.
- **Turn the check off** with the **Check for updates** switch, or set `FLEX_PATCHBAY_UPDATE_CHECK=off` where the proxy runs, which wins over the switch.

```sh
flex-patchbay update            # install the newest version now
flex-patchbay update auto on    # install new versions on their own, 72 h after release
flex-patchbay update auto off   # only tell me (the default)
```

</details>

<details>
<summary><strong>Install the settings page as an app</strong></summary>

Chrome and Edge offer to install the settings page (the install icon in the address bar, or **Install flex-patchbay** in the menu). It then opens in its own window, with its own icon in the taskbar and the Start menu or Launchpad.

- The installed page shows the settings while the proxy runs. When the proxy is not running, it shows how to start it, instead of a connection error. It cannot start the proxy itself; use the app shortcut or `flex-patchbay`.
- The installed page opens without a sign-in, so after the proxy starts again it shows how to get in. The app shortcut and the tray open the page signed in, in a window of their own with a Chromium browser, which makes them the better way back.
- It stores only that one offline page. No setting, key or answer from the proxy is cached.
- The app belongs to the address, port included: a proxy started with another `--port` is another app.

</details>

<details>
<summary><strong>Tray icon and log</strong></summary>

**Tray icon (Windows).** While the proxy runs, an icon in the notification area offers **Open settings**, **Status**, **Restart**, **Start with Windows** and **Quit**, plus **Update to X.Y.Z** while a newer version is available. **Quit** does what `flex-patchbay stop` does. macOS and Linux have no tray icon.

**Log.** The background proxy writes its start, stop and unexpected errors to `proxy.log` in the [settings folder](#settings-folder), with every saved key masked. Past 1 MB the file moves to `proxy.log.1`, and only that one previous copy is kept.

</details>

## Command-line options

<details>
<summary>Every command and option of <code>flex-patchbay</code></summary>

| Command or option | What it does |
| :-- | :-- |
| `status` | Shows whether the proxy runs, where, since when, whether it starts with the system, and whether the app shortcut is on |
| `stop` | Stops the proxy |
| `autostart on`, `autostart off` | Starts the proxy when you log in, or stops doing so. Needs a global install |
| `shortcut on`, `shortcut off` | Adds flex-patchbay to the desktop and to the Start menu, Applications or the app menu, so system search finds it, or removes it. Needs a global install |
| `update` | Installs the newest version now. The proxy restarts on it, and goes back to the version you had if the new one does not start. Needs a global install |
| `update auto on`, `update auto off` | Installs new versions on their own, 72 hours after release, or only tells you about them (the default) |
| `--port <number>` | Listens on another port of `127.0.0.1`. The default is `4180`, or the value of `FLEX_PATCHBAY_PORT` |
| `--no-open` | Starts without opening the settings page |
| `--foreground` | Runs the proxy in this terminal until Ctrl+C, as versions before 0.9.0 did |
| `-h`, `--help` | Shows the commands and options |
| `-v`, `--version` | Shows the version |

`FLEX_PATCHBAY_HOME` moves the settings folder. It takes an absolute path. `FLEX_PATCHBAY_UPDATE_CHECK=off` turns the update check off.

</details>

## How fallback works

The proxy tries the entries of the matching route in order.

- An automatic entry counts as one entry per preset model of its provider, best first. A model that is out of quota or retired moves on to the provider's next model before the next provider.
- An entry that answers with a rate limit, a server error, a bad key or an unknown model goes on a cooldown, and the request moves to the next entry.
- Once the first byte of an answer has reached the harness, the proxy stays with that provider, because the harness has already started reading.
- When every entry fails, the error names each entry and why it failed. When every entry is cooling down, the proxy answers 429 with `retry-after`.
- Saving a provider's key, removing it, or changing the provider on the **Providers** page ends that provider's cooldowns, so a fixed key or model is tried on the next request. Saving routes ends none. **Status** lists each cooldown with a button that ends it.

<details>
<summary>How long each failure rests, and how long the proxy waits</summary>

| Failure | Cooldown |
| :-- | :-- |
| Rate limit (429) | That entry rests 1 minute, or for the provider's `retry-after` up to one day |
| Account quota used up (429 with no requests left until a reset more than 2 minutes away, or a per-day limit, such as OpenRouter's free daily cap) | Every entry of that provider rests until the reset, or 1 hour when none is given, up to one day |
| Server error or network failure | The proxy tries the same entry once more, then that entry rests 30 seconds |
| No answer in time | The request moves on at once, and that entry rests 5 minutes |
| Rejected key (401, 403) | Every entry of that provider rests 5 minutes |
| No credit (402, or a provider's out-of-credit message under a 429 or 400, such as OpenAI's and Anthropic's) | Every entry of that provider rests 5 minutes, and **Status** says "no credit" |
| Unknown model (404) | That entry rests 5 minutes |

The proxy waits 60 seconds for the first byte (600 for a local provider such as Ollama) and 120 seconds between bytes before it moves on.

</details>

**Paid providers.** Presets marked paid, such as Anthropic, OpenAI, DeepSeek, Moonshot (Kimi) and xAI, take part in a chain only after you allow paid use with **Enable paid use** on their row of the **Providers** screen. Its panel also sets a daily request cap. Past the cap, the provider's entries are skipped until local midnight. A free provider takes a cap too, through `dailyRequestCap` in `settings.json`.

**Ollama on your computer.** The Ollama preset needs no key: install Ollama, pull a model, and click **Activate** on its row. Its installed chat models join the end of the **Any model** list and the harness pickers; embedding models are left out. Coding agents need Ollama's context length raised to 32k or more; the [provider notes](docs/guides/providers.md) say how.

## Protocols

To use another harness, set its base URL to `http://127.0.0.1:4180/v1` (or `http://127.0.0.1:4180` for Anthropic clients) and paste the access token from **Harnesses** as its API key. Upstream, the proxy talks to any provider that speaks OpenAI Chat Completions, the OpenAI Responses API or Anthropic Messages. The OpenAI preset uses the Responses API, since OpenAI's current models take tools with reasoning only there.

<details>
<summary>The paths the proxy answers, and which harness uses each</summary>

The proxy speaks the three request formats harnesses use, on these paths:

| Path | Format | Used by |
| :-- | :-- | :-- |
| `/v1/messages` | Anthropic Messages | Claude Code |
| `/v1/messages/count_tokens` | Anthropic token counting | Claude Code |
| `/v1/chat/completions` | OpenAI Chat Completions | Hermes Agent and most other tools |
| `/v1/responses` | OpenAI Responses | Codex |
| `/v1/models` | Model list: the route names, `auto`, and each model of a provider that can answer (a free one with its key, a paid one you allowed), as `<provider>/<model>`, in the **Any model** order | Any harness that lists models |

</details>

## Settings folder

| System | Default folder |
| :-- | :-- |
| Windows | `%APPDATA%\flex-patchbay` |
| macOS | `~/Library/Application Support/flex-patchbay` |
| Linux | `$XDG_CONFIG_HOME/flex-patchbay`, or `~/.config/flex-patchbay` |

<details>
<summary>What each file in the folder holds</summary>

- `settings.json`: providers you added or changed, and routes;
- `secrets.enc`: saved keys, the access token and the harness records, encrypted;
- `usage.json`: the request counts behind each daily cap;
- `.env`: keys you write by hand, if any;
- `secrets.json`: the access token and the harness records, only on a system without a keychain;
- `choices.json`: your answers to the page's offers, and the update switches;
- `update-state.json`: a version that failed to install or start, so automatic updates skip it, and an update that left the proxy stopped, until you dismiss it on **Status**;
- `proxy.pid`: the process, port and version of the running proxy;
- `proxy.log` and `proxy.log.1`: the proxy's log and its one previous copy.

</details>

## Provider terms

flex-patchbay is a tool to connect agent harnesses to models and test how they work together. It gives no access to any model of its own: you use your own keys, and each provider's terms apply to you.

- Read each provider's terms before you add it, and follow them. Free tiers differ in what they allow, such as production use, and in what they do with the content you send.
- [Provider notes](docs/guides/providers.md) summarizes those terms with links to the sources. Terms change: when the notes and a provider's own terms disagree, the provider's terms count.
- When a provider fails, the proxy sends the request to the next one. That does not change what any provider allows, and flex-patchbay is not meant to get around a provider's limits.

## Security

- **Keys at rest.** The page encrypts saved keys (AES-256-GCM) into `secrets.enc`. The 32-byte master key stays in the system keychain: Windows Credential Manager, macOS Keychain or the Linux Secret Service. Without a keychain, as on a headless Linux server, keys stay in `.env` and the rest in `secrets.json`, both readable by your user alone.
- **Where a key comes from.** The proxy reads a key from the process environment first, then from `secrets.enc`, then from `.env`. Saving a key on the page moves it out of `.env`.
- **A key goes to its own host.** A saved key reaches only the hosts it was saved for: the provider's preset host, or the host of each provider that named the key when you saved it on the page. A base URL moved to another host, a `{VARIABLE}` in a base URL that names a key, or a custom provider that names another key or an environment variable such as `GITHUB_TOKEN` leaves that provider not ready, and no request leaves for that host until you save the key again. Keys saved before 0.19.0 are bound to the providers they served at the first start of 0.19.0.
- **Keys stay out of sight.** The page shows a key's last four characters at most. Keys never appear in URLs, logs, error messages or settings responses, and the proxy removes a key from a provider error before passing it on.
- **Updates.** The update check runs `npm view` with your own npm config, and an update installs one exact version without install scripts. Each version from 0.19.0 on is published from this repository's release workflow with npm provenance, and automatic updates install only a version whose provenance names that workflow at its tag. The update process never loads the keychain module, and it receives the open page sessions over the private channel between processes, as a restart does.
- **Local only.** The proxy listens on `127.0.0.1`. It refuses requests without the access token, requests whose Host is not loopback, and requests from other web pages.
- **Your user only.** The proxy never hands out its access token: the command line reads it from your vault, which only your user can open, and a harness reads it from the settings file Connect wrote. The settings page opens from `flex-patchbay` or the tray's **Open settings**, with a link that works once and within 2 minutes; the page then keeps an HttpOnly cookie until the proxy stops, unused for 12 hours, or 7 days old. An address typed by hand or a bookmark shows how to get in.
- **Limits.** A program that runs as your own user can open your vault, and an administrator can read everything. On Linux and macOS, other users can see a process's command line, so the one-time link is visible to them while the browser starts; it still lets one browser in, once. A browser sends the page's cookie to every port on `127.0.0.1`, so a page you open yourself on another local port while the proxy runs receives it; pages that other sites open do not.

## Not supported

- Signing in with a subscription (ChatGPT, Copilot, Claude.ai) instead of an API key.
- More than one key or account per provider.
- Hosting the proxy for other people or other machines.
- Choosing providers by cost, latency or quality. The chain order is the only rule.
- Response caching and telemetry.

## Development

Clone the repository, then:

```sh
npm install
npm test          # Vitest
npm run lint      # Biome with fixes, then the TypeScript check
npm run build     # compiles the server to dist/server and the page to dist/web
```

To run from source, start `node src/server/cli.start.ts`. Node runs the TypeScript files directly. For the page with hot reload, keep the proxy running and start `npm run dev:web` in another terminal; Vite forwards `/api` and `/v1` to the proxy.

`src/server/` holds the CLI, the proxy and the settings API. `src/web/` holds the settings page, a React app. [docs/wire-contracts.md](docs/wire-contracts.md) records the request and stream formats of each harness and provider.

## License

[MIT](LICENSE)

## Author

Created by **Thiago Cajaíba**: [GitHub](https://github.com/thiagocajadev) · [thiagocaja.dev](https://thiagocaja.dev). Problems and ideas go to [GitHub issues](https://github.com/thiagocajadev/flex-patchbay/issues).

## Disclaimer

flex-patchbay is an experimental project, built for study and learning. It is provided as is, with no warranty and no promise of support, under the [MIT License](LICENSE).

It is not affiliated with, endorsed by or sponsored by Anthropic, OpenAI, Nous Research, NVIDIA, OpenRouter or any other harness or provider it connects to. Their names only identify the tools it works with.

Each provider's terms and limits apply to you, as [Provider terms](#provider-terms) explains. Use it at your own risk.
