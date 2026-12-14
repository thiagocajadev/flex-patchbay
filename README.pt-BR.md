<!-- prettier-ignore -->
<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/flex-patchbay-animated-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/logo/flex-patchbay-animated.svg">
    <img src="https://cdn.jsdelivr.net/gh/thiagocajadev/flex-patchbay@main/assets/logo/flex-patchbay-animated.svg" alt="O robô do flex-patchbay levando o cabo de um modelo para o próximo" width="440">
  </picture>
  <h1 align="center">flex-patchbay</h1>
  <p align="center">
    Um proxy local e uma página de configuração que ligam qualquer harness de agente a qualquer provedor de modelos, com fallback entre planos gratuitos.<br>
    <a href="README.md">English version</a>
  </p>
  <a href="https://www.npmjs.com/package/flex-patchbay"><img src="https://img.shields.io/npm/v/flex-patchbay?style=flat-square&logo=npm&color=cb3837" alt="Versão no npm" /></a>
  <a href="https://www.npmjs.com/package/flex-patchbay"><img src="https://img.shields.io/npm/dm/flex-patchbay?style=flat-square&logo=npm&color=cb3837" alt="Downloads no npm por mês" /></a>
  <a href="https://github.com/thiagocajadev/flex-patchbay/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/thiagocajadev/flex-patchbay/ci.yml?branch=main&style=flat-square&logo=github&label=CI" alt="Status do CI" /></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D24.12-brightgreen?style=flat-square&logo=nodedotjs" alt="Node 24.12 ou superior" /></a>
  <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-7.0-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 7.0" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="Licença: MIT" /></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/changelog-keep%20a%20changelog-f5a623?style=flat-square" alt="Changelog" /></a>
</div>

<br>

O flex-patchbay é um pacote npm que sobe com um comando. Ele roda um servidor web pequeno na sua máquina e abre uma página de configuração. A partir daí, harnesses de agente como Claude Code, Codex, Hermes e OpenCode mandam as requisições para esse proxy, e o proxy repassa cada uma para os provedores de modelos que você escolheu.

Quando um provedor falha ou atinge o limite, o proxy manda a requisição para o próximo da sua lista. O harness continua funcionando, e você não reconfigura nada.

```mermaid
flowchart LR
    H["Harness<br>Claude Code, Codex,<br>Hermes, OpenCode"] -->|"requisição + token de acesso"| P["flex-patchbay<br>127.0.0.1:4180"]
    P -->|"1º"| A["Provedor A"]
    P -.->|"A falhou"| B["Provedor B"]
    P -.->|"B falhou"| C["Provedor C"]
```

A gravação abaixo acompanha uma configuração com o Claude Code: salvar as chaves, dar a um nome de modelo a sua própria cadeia de fallback, escolher esse modelo no `/model` e ver na **Status** qual provedor respondeu. Ela termina na tela Sobre e na página em português.

<img src="assets/demo/flex-patchbay-demo.pt-BR.gif" alt="Gravação das páginas Providers e Routes, do Claude Code escolhendo a rota nemotron no /model e respondendo pelo NVIDIA NIM, da página Status, da tela Sobre e da página passando para o português" width="100%">

Quem vai usar lê de [Começo rápido](#comeco-rapido) até [Segurança](#seguranca). Quem vai alterar o código encontra a preparação local em [Desenvolvimento](#desenvolvimento). As tabelas de consulta ficam em blocos recolhidos: clique no título de um bloco para abri-lo. Os guias por harness e as notas de provedores estão em inglês.

## Conceitos fundamentais

| Conceito | O que é |
| :-- | :-- |
| **Harness** (programa de agente) | Um programa de agente que envia requisições a um modelo, como Claude Code, Codex, Hermes Agent ou OpenCode |
| **Provider** (provedor) | Um serviço que roda modelos atrás de uma chave de API, como NVIDIA NIM, OpenRouter ou Anthropic |
| **Route** (rota) | Uma regra que liga o nome de modelo pedido pelo harness a uma cadeia de fallback. `*` vale para qualquer nome, e `claude-*` para todo nome que começa com `claude-` |
| **Fallback chain** (cadeia de fallback) | A lista ordenada de provedores que uma rota tenta, do primeiro ao último. Uma entrada em **Automático** não tem modelo no `settings.json` e usa os modelos do preset do provedor, do melhor para o seguinte |
| **Access token** (token de acesso) | Um segredo que o proxy cria e guarda no cofre criptografado do seu usuário. O harness o envia em cada requisição, e assim outros usuários, outros programas e páginas web não conseguem usar o proxy |
| **Settings folder** (pasta de configuração) | A pasta onde o flex-patchbay guarda as configurações e as chaves criptografadas |

<a id="comeco-rapido"></a>

## Começo rápido

Você precisa do Node.js 24.12 ou superior e de uma chave de API de pelo menos um provedor. As [notas de provedores](docs/guides/providers.md) listam os planos gratuitos.

1. Suba o proxy:

   ```sh
   npx flex-patchbay
   ```

   Ele sobe o proxy em segundo plano em `http://127.0.0.1:4180`, abre a página de configuração no navegador e devolve o terminal. Você pode fechar o terminal e o navegador: os harnesses alcançam o proxy até você pará-lo ou sair do sistema. Veja [Serviço em segundo plano](#servico-em-segundo-plano). O botão **PT-BR** no topo mostra a página em português.

2. Em **Provedores**, cole uma chave, clique em **Testar** e salve.
3. Em **Rotas**, coloque seus provedores em ordem em **Qualquer modelo**.
   - Sem nenhuma rota ainda, a página propõe todos os provedores grátis com chave, mais os pagos que você liberou, cada um em **Automático (melhor)**. Ela não grava nada até você clicar em **Salvar rotas**.
   - Salvar a chave de um provedor grátis põe esse provedor no fim da lista em **Automático (melhor)** quando ele ainda não está nela. Sem nenhuma rota ainda, isso cria a lista.
   - Rotas para um nome de modelo ficam em **Rotas avançadas**.
4. Em **Harnesses**, clique em **Conectar** no seu harness.
   - Codex e Hermes pedem um único nome de modelo. Escolha `auto` para descer pela lista **Qualquer modelo**, ou escolha uma rota ou um modelo de provedor, marcado `free` ou `paid`.
   - O Conectar grava o endereço do proxy e o token de acesso no arquivo de configuração do próprio harness, e guarda uma cópia desse arquivo.
   - Daí em diante, o proxy atualiza sozinho o harness conectado quando você salva chaves, provedores ou rotas, e cada vez que o proxy inicia.
5. Rode o harness como sempre. **Status** lista cada requisição, o provedor que respondeu e os provedores em descanso depois de uma falha.

Cada harness tem um guia, em inglês, que mostra o que o Conectar grava e como desfazer:

- [Claude Code](docs/guides/claude-code.md)
- [Codex](docs/guides/codex.md)
- [Hermes Agent](docs/guides/hermes.md)
- [OpenCode](docs/guides/opencode.md)

## Exemplos

Cada exemplo é um `settings.json` com um README curto. Copie para a sua [pasta de configuração](#pasta-de-configuracao) ou monte a mesma rota na tela **Rotas**.

| Exemplo | Harness | Cadeia |
| :-- | :-- | :-- |
| [Hermes com Claude](examples/hermes-claude/README.md) | Hermes Agent | Claude Sonnet, depois Claude Haiku, depois Nemotron gratuito no OpenRouter |
| [Claude Code com Nemotron](examples/claude-code-nemotron/README.md) | Claude Code | Nemotron Super VL na NVIDIA NIM, depois no OpenRouter, depois Nemotron Lightning |
| [Codex com Mistral](examples/codex-mistral/README.md) | Codex | Mistral Large, depois Mistral Small, depois Nemotron na NVIDIA NIM |

<a id="servico-em-segundo-plano"></a>

## Serviço em segundo plano

`flex-patchbay` sem comando roda o proxy como um processo escondido em segundo plano e volta.

- Rode de novo e ele abre a página do proxy que já está rodando.
- Se esse proxy for de outra versão, ele o para e sobe o instalado.
- Ele nunca sobe um segundo proxy para a mesma pasta de configuração.

```sh
flex-patchbay status   # versão, endereço, processo, desde quando, se inicia com o sistema, atalho do app
flex-patchbay stop     # para o proxy; sai com 0 quando nada está rodando
```

O proxy não se reinicia depois de uma queda, e a página de configuração não o para: parar fica na linha de comando e na bandeja.

**Restart** na bandeja, ou na página **Status** de um proxy em segundo plano, sobe um proxy novo na mesma porta e encerra o antigo. Carrega uma versão nova, ou um build novo de um checkout ligado com `npm link`, sem terminal. As requisições em andamento param, e os descansos e a lista de **Requisições recentes** começam vazios. Uma página de configuração aberta continua conectada: o proxy antigo passa as sessões da página ao novo pelo canal privado entre os dois processos, nunca por linha de comando, variável ou URL. Quando o proxy novo não sobe, o antigo retoma a porta e continua rodando, então um restart nunca deixa o proxy parado. Um proxy iniciado com `--foreground` reinicia com Ctrl+C e uma nova execução. Configurações e chaves não pedem restart: o proxy as lê a cada requisição.

<details>
<summary><strong>Iniciar com o sistema</strong>: precisa de instalação global</summary>

Instale o pacote globalmente e ligue pela linha de comando ou pelo botão **Iniciar com o sistema** na tela **Status**:

```sh
npm i -g flex-patchbay
flex-patchbay autostart on
```

Precisa de instalação global porque o `npx` roda o pacote de um cache que pode ser apagado. Pelo `npx`, o proxy roda até você pará-lo ou sair do sistema, e a tela **Status** mostra o comando de instalação.

| Sistema | O que `autostart on` grava |
| :-- | :-- |
| Windows | O valor `flex-patchbay` em `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, sem direitos de administrador. Ele sobe o Node pelo `conhost.exe --headless`, então nenhuma janela abre ao entrar no sistema |
| macOS | Um LaunchAgent, `~/Library/LaunchAgents/dev.flex-patchbay.plist` |
| Linux | Uma unit de usuário do systemd, `~/.config/systemd/user/flex-patchbay.service`, habilitada com `systemctl --user` |

As entradas de macOS e Linux seguem o que a documentação de cada sistema descreve, mas até agora só a entrada do Windows foi testada numa máquina de verdade.

</details>

<details>
<summary><strong>Atalho do app</strong>: abra o flex-patchbay pela área de trabalho ou pela busca do sistema</summary>

Com a instalação global, coloque o flex-patchbay na área de trabalho e na lista de apps do sistema, para abrir como qualquer outro app: clique duas vezes no ícone da área de trabalho, ou digite o nome na busca do Windows, no Spotlight ou no menu de aplicativos. Na primeira vez que a página de configuração abre numa instalação global, ela oferece isso num clique (**Criar atalhos** ou **Agora não**, perguntado uma vez só). Ligue depois pela linha de comando ou pelo botão **Atalho do app** na tela **Status**:

```sh
npm i -g flex-patchbay
flex-patchbay shortcut on    # shortcut off remove tudo o que ele gravou
```

O atalho roda `flex-patchbay`: sobe o proxy em segundo plano quando ele não está rodando e abre a página de configuração com acesso. Quando o navegador padrão é Chrome, Edge, Brave ou Vivaldi, a página abre numa janela própria, sem barra de endereço; com outro navegador, abre numa aba. O **Open settings** da bandeja e o comando `flex-patchbay` abrem do mesmo jeito. Precisa de instalação global pelo mesmo motivo do Iniciar com o sistema. Nada é gravado na instalação; só o `shortcut on` grava.

| Sistema | O que `shortcut on` grava |
| :-- | :-- |
| Windows | `flex-patchbay.lnk` em `%APPDATA%\Microsoft\Windows\Start Menu\Programs` e na sua área de trabalho (a pasta que o Windows indica, OneDrive incluído), sem direitos de administrador. Ele roda o Node pelo `conhost.exe --headless`, então nenhuma janela abre, e mostra o ícone do flex-patchbay |
| macOS | Um app, `~/Applications/flex-patchbay.app`, com o ícone do flex-patchbay |
| Linux | `~/.local/share/applications/flex-patchbay.desktop` (ou dentro de `XDG_DATA_HOME`), e o ícone em `icons/hicolor` ali, mais uma cópia na área de trabalho que o `xdg-user-dir DESKTOP` indica (senão `~/Desktop`), marcada como confiável onde existe `gio` |

Uma área de trabalho que não aceita o atalho mantém o do menu Iniciar ou do menu de apps, e o comando ou a página diz o que falhou. Rode `shortcut on` de novo depois de mudar a `--port` ou trocar o Node de lugar. Como no Iniciar com o sistema, até agora só o atalho do Windows foi testado numa máquina de verdade.

</details>

<details>
<summary><strong>Atualizações</strong>: avisadas na página, instaladas com um clique, ou sozinhas se você quiser</summary>

Uma instalação global fica sabendo de versões novas sozinha. Ao iniciar e uma vez por dia, o proxy roda `npm view flex-patchbay` no registro da sua configuração do npm, e a tela **Status**, o ícone na bandeja e a linha de comando mostram o que ele achou. Nada mais sai da sua máquina, e um registro que não responde deixa o último estado conhecido como está.

- **Atualizar agora.** **Atualizar para X.Y.Z** na tela **Status** ou no ícone na bandeja, ou `flex-patchbay update`, instala a versão mais nova na hora e mostra há quanto tempo ela saiu. Ele instala exatamente essa versão com `npm install -g flex-patchbay@X.Y.Z --ignore-scripts`, então nenhum script de instalação do pacote ou de uma dependência roda.
- **Atualizações automáticas** ficam desligadas até você ligar, pelo aviso que a página de configurações mostra uma vez, pela chave **Atualizações automáticas** na tela **Status** ou com `flex-patchbay update auto on`. Aí uma versão se instala sozinha 72 horas depois de publicada, então uma versão com defeito costuma ser retirada antes. As atualizações automáticas nunca mudam de versão major e nunca tentam de novo uma versão que falhou na sua máquina.
- **Procedência.** Antes de uma atualização, o proxy confere que a procedência (provenance) da versão no npm aponta o fluxo de release deste repositório na tag dessa versão, com `npm audit signatures` numa pasta descartável. A tela **Status** mostra o resultado embaixo da versão. As atualizações automáticas só instalam uma versão que passa. **Atualizar agora** instala uma que não passa depois de um aviso, porque foi você que pediu.
- **A troca.** Antes de instalar, o proxy espera não haver nenhuma requisição em andamento. Depois entrega a porta e as páginas abertas a um pequeno processo de atualização e para, porque o Windows mantém em uso os arquivos de um programa que está rodando. O processo de atualização instala, inicia o proxy novo e confere que ele responde em 30 segundos e roda a versão instalada. As páginas de configurações abertas continuam com acesso. A porta fica fechada durante a instalação, cerca de um minuto.
- **Volta atrás.** Se a instalação falha, ou a versão nova não inicia, o processo de atualização instala a versão que você tinha e a inicia de novo. A tela **Status** avisa, e o `proxy.log` na [pasta de configuração](#pasta-de-configuracao) tem cada passo.
- **Parado.** Se nem a versão que você tinha volta a iniciar, nenhum proxy fica rodando. O processo de atualização mostra uma notificação do sistema com o comando que resolve (no Linux, quando o `notify-send` está instalado), `flex-patchbay status` mostra o mesmo, e o próximo proxy mostra o aviso na tela **Status** até você dispensar.
- **O que nunca se atualiza.** Uma execução pelo `npx`, um checkout e um `npm link` ficam como estão, porque o npm os trocaria por uma cópia publicada; a tela **Status** diz por quê. Um proxy iniciado com `--foreground` mostra as versões novas, mas não as instala. O proxy nunca instala uma versão mais antiga, uma descontinuada ou uma prévia.
- **Desligue a verificação** com a chave **Verificar atualizações**, ou defina `FLEX_PATCHBAY_UPDATE_CHECK=off` onde o proxy roda, que vale mais que a chave.

```sh
flex-patchbay update            # instala a versão mais nova agora
flex-patchbay update auto on    # instala versões novas sozinho, 72 h depois do lançamento
flex-patchbay update auto off   # só me avisa (o padrão)
```

</details>

<details>
<summary><strong>Instale a página de configuração como app</strong></summary>

O Chrome e o Edge oferecem instalar a página de configuração (o ícone de instalar na barra de endereço, ou **Instalar flex-patchbay** no menu). Ela passa a abrir na própria janela, com ícone próprio na barra de tarefas e no menu Iniciar ou no Launchpad.

- A página instalada mostra a configuração enquanto o proxy roda. Quando o proxy não está rodando, ela mostra como subi-lo, em vez de um erro de conexão. Ela não sobe o proxy sozinha; use o atalho do app ou `flex-patchbay`.
- A página instalada abre sem acesso, então depois que o proxy sobe de novo ela mostra como entrar. O atalho do app e a bandeja abrem a página com acesso, numa janela própria com um navegador Chromium, e por isso são o melhor caminho de volta.
- Ela guarda só essa página offline. Nenhuma configuração, chave ou resposta do proxy fica em cache.
- O app pertence ao endereço, com a porta: um proxy subido com outra `--port` é outro app.

</details>

<details>
<summary><strong>Ícone na bandeja e log</strong></summary>

**Ícone na bandeja (Windows).** Enquanto o proxy roda, um ícone na área de notificação oferece **Open settings**, **Status**, **Restart**, **Start with Windows** e **Quit**, além de **Update to X.Y.Z** enquanto houver uma versão mais nova. **Quit** faz o mesmo que `flex-patchbay stop`. macOS e Linux não têm ícone na bandeja.

**Log.** O proxy em segundo plano grava início, parada e erros inesperados em `proxy.log` na [pasta de configuração](#pasta-de-configuracao), com toda chave salva mascarada. Passando de 1 MB, o arquivo vira `proxy.log.1`, e só essa cópia anterior fica.

</details>

## Opções de linha de comando

<details>
<summary>Todos os comandos e opções do <code>flex-patchbay</code></summary>

| Comando ou opção | O que faz |
| :-- | :-- |
| `status` | Mostra se o proxy roda, onde, desde quando, se inicia com o sistema e se o atalho do app está ligado |
| `stop` | Para o proxy |
| `autostart on`, `autostart off` | Sobe o proxy quando você entra no sistema, ou deixa de subir. Precisa de instalação global |
| `shortcut on`, `shortcut off` | Coloca o flex-patchbay na área de trabalho e no menu Iniciar, em Aplicativos ou no menu de apps, para a busca do sistema achar, ou remove. Precisa de instalação global |
| `update` | Instala a versão mais nova agora. O proxy reinicia nela, e volta para a versão que você tinha se a nova não iniciar. Precisa de instalação global |
| `update auto on`, `update auto off` | Instala versões novas sozinho, 72 horas depois do lançamento, ou só avisa delas (o padrão) |
| `--port <número>` | Escuta em outra porta de `127.0.0.1`. O padrão é `4180`, ou o valor de `FLEX_PATCHBAY_PORT` |
| `--no-open` | Sobe sem abrir a página de configuração |
| `--foreground` | Roda o proxy neste terminal até o Ctrl+C, como as versões antes da 0.9.0 |
| `-h`, `--help` | Mostra os comandos e as opções |
| `-v`, `--version` | Mostra a versão |

`FLEX_PATCHBAY_HOME` muda a pasta de configuração. Ela recebe um caminho absoluto. `FLEX_PATCHBAY_UPDATE_CHECK=off` desliga a verificação de atualizações.

</details>

## Como o fallback funciona

O proxy tenta as entradas da rota correspondente em ordem.

- Uma entrada automática conta como uma entrada por modelo do preset do provedor, do melhor para o seguinte. Um modelo sem cota ou retirado passa para o próximo modelo do mesmo provedor antes do provedor seguinte.
- Uma entrada que responde com limite de taxa, erro de servidor, chave recusada ou modelo desconhecido entra em descanso, e a requisição passa para a próxima entrada.
- Depois que o primeiro byte de uma resposta chega ao harness, o proxy fica com aquele provedor, porque o harness já começou a ler.
- Quando todas as entradas falham, o erro cita cada entrada e o motivo da falha. Quando todas estão em descanso, o proxy responde 429 com `retry-after`.
- Salvar a chave de um provedor, removê-la ou mudar o provedor na página **Providers** encerra os descansos dele, então uma chave ou um modelo corrigido é tentado na próxima requisição. Salvar rotas não encerra nenhum. A **Status** lista cada descanso com um botão que o encerra.

<details>
<summary>Quanto tempo cada falha descansa, e quanto o proxy espera</summary>

| Falha | Descanso |
| :-- | :-- |
| Limite de taxa (429) | A entrada descansa 1 minuto, ou o `retry-after` do provedor, até um dia |
| Cota da conta esgotada (429 sem requisições restantes até um reset a mais de 2 minutos, ou um limite por dia, como o limite diário gratuito do OpenRouter) | Todas as entradas daquele provedor descansam até o reset, ou 1 hora quando nenhum é informado, até um dia |
| Erro de servidor ou de rede | O proxy tenta a mesma entrada mais uma vez; depois ela descansa 30 segundos |
| Sem resposta a tempo | A requisição passa adiante na hora, e a entrada descansa 5 minutos |
| Chave recusada (401, 403) | Todas as entradas daquele provedor descansam 5 minutos |
| Sem crédito (402, ou a mensagem de falta de crédito de um provedor num 429 ou 400, como a da OpenAI e a da Anthropic) | Todas as entradas daquele provedor descansam 5 minutos, e a **Status** mostra "sem crédito" |
| Modelo desconhecido (404) | A entrada descansa 5 minutos |

O proxy espera 60 segundos pelo primeiro byte (600 para um provedor local como o Ollama) e 120 segundos entre bytes antes de passar adiante.

</details>

**Provedores pagos.** Os presets marcados como pagos, como Anthropic, OpenAI, DeepSeek, Moonshot (Kimi) e xAI, só entram numa cadeia depois que você libera o uso pago em **Habilitar uso pago**, na linha deles da tela **Provedores**. O mesmo painel define um limite diário de requisições. Passado o limite, as entradas do provedor ficam de fora até a meia-noite local. Um provedor gratuito também aceita limite, pelo campo `dailyRequestCap` do `settings.json`.

**Ollama no seu computador.** O preset do Ollama não precisa de chave: instale o Ollama, baixe um modelo e clique em **Ativar** na linha dele. Os modelos de chat instalados entram no fim da lista **Qualquer modelo** e nos seletores dos harnesses; os modelos de embedding ficam de fora. Agentes de código precisam do contexto do Ollama em 32k ou mais; as [notas dos provedores](docs/guides/providers.md) explicam como.

## Protocolos

Para usar outro harness, aponte a URL base dele para `http://127.0.0.1:4180/v1` (ou `http://127.0.0.1:4180` em clientes da Anthropic) e cole o token de acesso da tela **Harnesses** como chave de API. Do outro lado, o proxy conversa com qualquer provedor que fale OpenAI Chat Completions, a Responses API da OpenAI ou Anthropic Messages. O preset da OpenAI usa a Responses API, porque os modelos atuais da OpenAI só aceitam ferramentas com raciocínio por ela.

<details>
<summary>Os caminhos que o proxy atende, e qual harness usa cada um</summary>

O proxy fala os três formatos de requisição que os harnesses usam, nestes caminhos:

| Caminho | Formato | Usado por |
| :-- | :-- | :-- |
| `/v1/messages` | Anthropic Messages | Claude Code |
| `/v1/messages/count_tokens` | Contagem de tokens da Anthropic | Claude Code |
| `/v1/chat/completions` | OpenAI Chat Completions | Hermes Agent e a maioria das outras ferramentas |
| `/v1/responses` | OpenAI Responses | Codex |
| `/v1/models` | Lista de modelos: os nomes das rotas, `auto` e cada modelo de um provedor que pode responder (um gratuito com sua chave, um pago que você liberou), como `<provedor>/<modelo>`, na ordem de **Qualquer modelo** | Qualquer harness que lista modelos |

</details>

<a id="pasta-de-configuracao"></a>

## Pasta de configuração

| Sistema | Pasta padrão |
| :-- | :-- |
| Windows | `%APPDATA%\flex-patchbay` |
| macOS | `~/Library/Application Support/flex-patchbay` |
| Linux | `$XDG_CONFIG_HOME/flex-patchbay`, ou `~/.config/flex-patchbay` |

<details>
<summary>O que cada arquivo da pasta guarda</summary>

- `settings.json`: os provedores que você adicionou ou alterou, e as rotas;
- `secrets.enc`: as chaves salvas, o token de acesso e os registros dos harnesses, criptografados;
- `usage.json`: as contagens de requisições de cada limite diário;
- `.env`: as chaves que você escreve à mão, se houver;
- `secrets.json`: o token de acesso e os registros dos harnesses, só num sistema sem chaveiro;
- `choices.json`: as suas respostas aos avisos da página e as chaves de atualização;
- `update-state.json`: uma versão que falhou ao instalar ou iniciar, para as atualizações automáticas a pularem, e uma atualização que deixou o proxy parado, até você dispensar o aviso em **Status**;
- `proxy.pid`: o processo, a porta e a versão do proxy que está rodando;
- `proxy.log` e `proxy.log.1`: o log do proxy e a cópia anterior dele.

</details>

## Termos dos provedores

O flex-patchbay é uma ferramenta para conectar harnesses de agente a modelos e testar como eles funcionam juntos. Ele não dá acesso a nenhum modelo: você usa as suas próprias chaves, e os termos de cada provedor valem para você.

- Leia os termos de cada provedor antes de adicioná-lo, e siga-os. Os planos gratuitos diferem no que permitem, como o uso em produção, e no que fazem com o conteúdo que você envia.
- As [notas de provedores](docs/guides/providers.md), em inglês, resumem esses termos com links para as fontes. Os termos mudam: quando as notas e os termos de um provedor divergem, valem os termos do provedor.
- Quando um provedor falha, o proxy manda a requisição para o próximo. Isso não muda o que nenhum provedor permite, e o flex-patchbay não serve para contornar os limites de um provedor.

<a id="seguranca"></a>

## Segurança

- **Chaves em repouso.** A página criptografa as chaves salvas (AES-256-GCM) em `secrets.enc`. A chave mestra de 32 bytes fica no chaveiro do sistema: Gerenciador de Credenciais do Windows, Keychain do macOS ou Secret Service no Linux. Sem chaveiro, como num servidor Linux sem interface gráfica, as chaves ficam no `.env` e o resto no `secrets.json`, os dois legíveis só pelo seu usuário.
- **De onde vem uma chave.** O proxy lê a chave primeiro das variáveis de ambiente do processo, depois do `secrets.enc`, depois do `.env`. Salvar uma chave pela página tira essa chave do `.env`.
- **Cada chave vai para o seu host.** Uma chave salva só chega aos hosts para os quais foi salva: o host do preset do provedor, ou o host de cada provedor que usava a chave quando você a salvou pela página. Uma base URL movida para outro host, uma `{VARIÁVEL}` numa base URL que nomeia uma chave, ou um provedor personalizado que nomeia outra chave ou uma variável de ambiente como `GITHUB_TOKEN` deixa esse provedor sem estar pronto, e nenhuma requisição sai para esse host até você salvar a chave de novo. As chaves salvas antes da 0.19.0 ficam ligadas aos provedores que elas atendiam no primeiro início da 0.19.0.
- **Chaves fora de vista.** A página mostra no máximo os quatro últimos caracteres de uma chave. As chaves nunca aparecem em URLs, logs, mensagens de erro ou respostas da API de configuração, e o proxy remove a chave de um erro do provedor antes de repassá-lo.
- **Atualizações.** A verificação roda `npm view` com a sua própria configuração do npm, e uma atualização instala uma versão exata sem scripts de instalação. Cada versão a partir da 0.19.0 é publicada pelo fluxo de release deste repositório com procedência do npm, e as atualizações automáticas só instalam uma versão cuja procedência aponta esse fluxo na tag dela. O processo de atualização nunca carrega o módulo do chaveiro e recebe as sessões das páginas abertas pelo canal privado entre os processos, como no reinício.
- **Só local.** O proxy escuta em `127.0.0.1`. Ele recusa requisições sem o token de acesso, requisições cujo Host não é loopback e requisições vindas de outras páginas web.
- **Só o seu usuário.** O proxy nunca entrega o token de acesso: a linha de comando o lê do seu cofre, que só o seu usuário abre, e o harness o lê do arquivo de configuração que o Conectar gravou. A página de configurações abre pelo `flex-patchbay` ou pelo **Open settings** do ícone na bandeja, com um link que vale uma vez e por 2 minutos; depois a página guarda um cookie HttpOnly até o proxy parar, ficar 12 horas sem uso ou completar 7 dias. Um endereço digitado à mão ou um favorito mostra como entrar.
- **Limites.** Um programa que roda como o seu próprio usuário consegue abrir o seu cofre, e um administrador lê tudo. No Linux e no macOS, outros usuários veem a linha de comando de um processo, então o link de uso único fica visível para eles enquanto o navegador abre; mesmo assim ele deixa entrar um navegador, uma vez. O navegador envia o cookie da página para todas as portas de `127.0.0.1`, então uma página que você mesmo abre em outra porta local enquanto o proxy roda o recebe; páginas abertas por outros sites, não.

## Fora do escopo

- Entrar com uma assinatura (ChatGPT, Copilot, Claude.ai) no lugar de uma chave de API.
- Mais de uma chave ou conta por provedor.
- Hospedar o proxy para outras pessoas ou outras máquinas.
- Escolher provedor por custo, latência ou qualidade. A ordem da cadeia é a única regra.
- Cache de respostas e telemetria.

## Desenvolvimento

Clone o repositório e rode:

```sh
npm install
npm test          # Vitest
npm run lint      # Biome com correções, depois a checagem do TypeScript
npm run build     # compila o servidor em dist/server e a página em dist/web
```

Para rodar a partir do código-fonte, use `node src/server/cli.start.ts`. O Node executa os arquivos TypeScript direto. Para a página com recarga automática, deixe o proxy rodando e use `npm run dev:web` em outro terminal; o Vite repassa `/api` e `/v1` para o proxy.

`src/server/` reúne a CLI, o proxy e a API de configuração. `src/web/` reúne a página de configuração, um app React. O [docs/wire-contracts.md](docs/wire-contracts.md) registra os formatos de requisição e de stream de cada harness e provedor.

## Licença

[MIT](LICENSE)

## Autor

Criado por **Thiago Cajaíba**: [GitHub](https://github.com/thiagocajadev) · [thiagocaja.dev](https://thiagocaja.dev). Problemas e ideias vão para as [issues do GitHub](https://github.com/thiagocajadev/flex-patchbay/issues).

## Aviso

O flex-patchbay é um projeto experimental, feito para estudo e aprendizado. Ele é oferecido como está, sem garantia e sem promessa de suporte, sob a [Licença MIT](LICENSE).

Ele não tem vínculo, aval nem patrocínio da Anthropic, da OpenAI, da Nous Research, da NVIDIA, do OpenRouter ou de qualquer outro harness ou provedor a que se conecta. Os nomes deles só identificam as ferramentas com que ele funciona.

Os termos e limites de cada provedor valem para você, como explica [Termos dos provedores](#termos-dos-provedores). O uso é por sua conta e risco.
