# Design — Deploy LAN (Proxmox LXC) + Totem/TV em Electron

**Data:** 2026-06-18
**Status:** Aprovado para planejamento
**Escopo:** Como os clientes Electron na LAN se conectam ao backend rodando em container LXC, e como o totem (máquina Windows dual-monitor) imprime senhas direto e exibe a TV de chamada.

## Contexto atual

- **Backend** (`backend/index.js`): Express + Socket.io na porta `8059`, mais um servidor TCP legado na `6502`. `server.listen(8059)` sem host → já escuta em `0.0.0.0` (todas as interfaces).
- O backend serve **todo o frontend estático** de `frontend/`: `dashboard.html` (painel atendente), `totem.html` (retira-senha), `painel.html` ("Painel TV"), `relatorios.html`, etc.
- **Painel Electron** (`main-electron.js` + `preload.js`): casca fina que lê `serverUrl` de um `config.json` (padrão `http://localhost:8059`), carrega `${serverUrl}/dashboard.html?sso_user=<usuárioWindows>` e cai em `config-servidor.html` (tela local) se a conexão falhar. Salva config em `%AppData%`. Já existe `distribuir-gpo.bat`.
- **Totem** (`frontend/totem.html`): hoje chama `window.print()` contando com o **modo quiosque do Chrome** (`--kiosk-printing`) pra impressão silenciosa; tem layout térmico `@media print` para Elgin i9 80mm já pronto.
- **Cenário físico do totem (importante):** a máquina-totem é **um PC Windows com 2 monitores** — a tela touch (retira senha, `totem.html`) e a **TV via HDMI** (painel de chamada, `painel.html`). Um único PC roda os dois.

## Decisões tomadas (brainstorming)

1. **Endereçamento por hostname DNS interno** (não IP). Registro A no DNS do Active Directory: `atende.mafra.sc.gov.br` → IP fixo do container.
2. **Totem em Electron** (não Chrome kiosk) para impressão 100% silenciosa via `webContents.print({ silent: true })`.
3. **Dois instaladores separados** (mesma base de código): `Mafra Atende Painel` e `Mafra Atende Totem`.
4. **TV faz parte do app do totem** — segunda janela fullscreen no monitor HDMI, não um instalador separado.

## Arquitetura

### Unidade 1 — Rede e conectividade

- **Container LXC**: IP fixo na LAN. Nenhuma mudança no código do servidor — `listen(8059)` já cobre `0.0.0.0`.
- **Firewall do container**: liberar `8059/tcp` (HTTP/WebSocket). Liberar `6502/tcp` apenas se o cliente legado e-PainelServidor ainda estiver em uso.
- **DNS**: registro A `atende.mafra.sc.gov.br` → IP do container, no DNS do AD.
- **Clientes gravam o hostname**, nunca o IP. Trocar o IP do container exige apenas atualizar o registro DNS — nenhuma máquina é reconfigurada.
- **Same-origin garantido**: as páginas usam `io()` e `fetch('/api/...')` relativos; carregadas de `http://atende.mafra.sc.gov.br:8059/...`, Socket.io e API resolvem para o container automaticamente. Sem mudança de frontend para conectividade.

### Unidade 2 — App Electron do Totem (dual-monitor)

Entrypoint novo: `main-totem.js`. Uma instância, **duas janelas fullscreen kiosk**:

| Janela | Conteúdo | Monitor (padrão) |
|--------|----------|------------------|
| Totem  | `${serverUrl}/totem.html`  | primário |
| TV     | `${serverUrl}/painel.html` | secundário (HDMI) |

- **Atribuição de telas**: `screen.getAllDisplays()`. Padrão: totem no primário, TV no não-primário. Sobrescrevível no `config.json` por índice (`totemDisplay`, `tvDisplay`).
- **Monitor único**: degrada para **totem-only** (a retira-senha nunca é bloqueada) e registra/exibe um aviso discreto de que a TV não foi detectada. Se um segundo monitor for conectado depois, re-layout no evento `display-added` (best-effort).
- **Impressão silenciosa**:
  - `preload-totem.js` substitui `window.print` por uma chamada `ipcRenderer.invoke('totem-print')`.
  - O processo principal executa, na webContents da janela do totem:
    `win.webContents.print({ silent: true, deviceName: <printerName>, margins: { marginType: 'none' } })`.
  - Reaproveita o `@media print` existente de `totem.html` — zero diálogo. **Nenhuma mudança funcional em `totem.html`** além de ser compatível com o override (que é transparente).
  - `printerName` vem do `config.json`. Vazio = impressora padrão do Windows; **recomendado** setar `"Elgin i9"` (nome exato da impressora no Windows) explicitamente.
  - **Erro de impressão** (térmica offline): o callback de `print` reporta falha → a janela do totem mostra estado "Erro na impressora" (via IPC de volta), sem travar a UI.
- **Endurecimento kiosk**:
  - Single-instance lock (`app.requestSingleInstanceLock`).
  - Auto-start no login do Windows (atalho de inicialização criado pelo instalador e/ou `app.setLoginItemSettings`).
  - Relançar em crash (`render-process-gone` / `child-process-gone` → `app.relaunch`).
  - Atalho oculto de administrador para sair (ex. `Ctrl+Shift+Q`).
  - Menu/bordas ocultos, cursor já escondido pelo CSS do totem.
  - Fallback `did-fail-load` → `config-servidor.html` (mesma mecânica do painel).

### Unidade 3 — App Electron do Painel (atendentes)

- Reaproveita o `main-electron.js` atual, renomeado para `main-painel.js`. Comportamento idêntico: carrega `${serverUrl}/dashboard.html?sso_user=<usuárioWindows>`, fallback `config-servidor.html`, ícone de bandeja, esconder ao fechar.
- **Único ajuste**: `serverUrl` padrão passa de `http://localhost:8059` para `http://atende.mafra.sc.gov.br:8059`.

### Unidade 4 — Empacotamento e distribuição

- **Base de código única**, dois entrypoints (`main-painel.js`, `main-totem.js`) e dois preloads (`preload.js`, `preload-totem.js`).
- **Dois alvos electron-builder** (configs separadas ou `--config`), gerando MSI:
  - `Mafra Atende Painel` (máquinas dos atendentes).
  - `Mafra Atende Totem` (a máquina-totem dual-monitor).
- **Config via GPO**: `config.json` distribuído por GPO (reaproveita `distribuir-gpo.bat`):
  - Painel: `{ "serverUrl": "http://atende.mafra.sc.gov.br:8059" }`.
  - Totem: `{ "serverUrl": "...", "printerName": "Elgin i9", "totemDisplay": 0, "tvDisplay": 1 }`.
- `config-servidor.html` permanece como fallback de configuração manual por máquina.

## Fluxo de dados (totem)

1. Cidadão toca num serviço em `totem.html` (monitor touch).
2. `fetch POST /api/senhas/gerar` → backend gera a senha e devolve o ticket.
3. `totem.html` preenche `#print-ticket-area` e chama `window.print()`.
4. Override do preload → IPC → main → `webContents.print({ silent: true, deviceName })` → impressão térmica direta.
5. Backend emite `nova-senha-espera`; a janela da TV (`painel.html` no HDMI) atualiza via Socket.io.
6. Modal de confirmação na tela do totem some após ~3s; volta à home.

## Tratamento de erros

- **Backend inacessível** (DNS/rede/container down): `did-fail-load` → `config-servidor.html` em ambos os apps.
- **Impressora offline**: estado "Erro na impressora" na UI do totem; não trava a fila (a senha já foi gerada no backend).
- **TV ausente** (1 monitor): totem-only + aviso discreto.
- **Segunda instância**: bloqueada pelo single-instance lock.

## Testes / verificação

- Conectividade: a partir de uma máquina cliente, `http://atende.mafra.sc.gov.br:8059/dashboard.html` carrega e o WebSocket conecta.
- Totem: clicar numa senha imprime direto na Elgin i9 sem nenhum diálogo; a TV no segundo monitor atualiza a chamada.
- Resiliência: derrubar o backend mostra a tela de config; religar reconecta. Monitor único cai pra totem-only. Impressora offline mostra erro sem travar.
- Build: ambos os MSIs instalam, criam atalhos e leem o `config.json` distribuído.

## Fora do escopo / premissas

- HTTP simples na LAN confiável (sem TLS); auth JWT inalterada.
- Sem mudança na lógica de filas/senhas do backend nem nos endpoints legados (TCP 6502, `/e-painel` — este último já restrito a localhost).
- Assume DNS do AD disponível para o registro A. Plano B sem mudança de código: IP fixo + `config.json` por GPO.
- TV permanece como `painel.html` servido pelo backend — sem reescrita.
