# Deploy LAN (LXC) + Totem/TV Electron Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Empacotar o painel e o totem (máquina Windows dual-monitor) como apps Electron que encontram o backend (container LXC) por hostname DNS, com o totem imprimindo senhas direto (silencioso) e exibindo a TV de chamada num segundo monitor.

**Architecture:** Duas lógicas puras compartilhadas e testáveis (resolução de config; atribuição de monitores) consumidas por dois entrypoints Electron — `main-painel.js` (janela única) e `main-totem.js` (duas janelas fullscreen kiosk: `totem.html` no monitor touch e `painel.html` na TV HDMI). Impressão silenciosa via `webContents.print({ silent: true })`, reaproveitando o `@media print` já existente em `totem.html`. Dois MSIs via electron-builder; `config.json` distribuído por GPO aponta para `http://atende.mafra.sc.gov.br:8059`.

**Tech Stack:** Electron 42, electron-builder 26 (MSI/win), Node test runner (`node:test`), Express/Socket.io (backend, inalterado).

---

## File Structure

- Create: `electron/config.js` — funções puras: escolher caminho do `config.json` e mesclar com defaults (serverUrl/printerName/totemDisplay/tvDisplay). Compartilhado painel+totem.
- Create: `electron/config.test.js` — testes do módulo de config.
- Create: `electron/display-layout.js` — função pura: dada a lista de displays + primário + overrides, decidir qual monitor recebe o totem e qual recebe a TV.
- Create: `electron/display-layout.test.js` — testes do módulo de layout.
- Create: `main-painel.js` — substitui `main-electron.js`; usa `electron/config.js`; default serverUrl = hostname.
- Delete: `main-electron.js` — renomeado para `main-painel.js`.
- Create: `main-totem.js` — app totem dual-monitor + impressão silenciosa + endurecimento kiosk.
- Create: `preload-totem.js` — expõe `electronAPI.saveConfig` e `electronAPI.printTicket`.
- Modify: `frontend/totem.html` — uma linha: usar `electronAPI.printTicket()` quando em Electron, senão `window.print()`.
- Create: `build/painel.json` — config electron-builder do painel.
- Create: `build/totem.json` — config electron-builder do totem.
- Create: `build/config-examples/painel.config.json` — exemplo de `config.json` (GPO).
- Create: `build/config-examples/totem.config.json` — exemplo de `config.json` (GPO).
- Modify: `package.json` — scripts `painel`/`totem`/`build-painel`/`build-totem`; remover bloco `build` inline.
- Modify: `README.md` — seção de deploy (DNS A-record, firewall do container, GPO).

---

## Task 1: Módulo de configuração compartilhado (TDD)

**Files:**
- Create: `electron/config.js`
- Test: `electron/config.test.js`

- [ ] **Step 1: Write the failing test**

```js
// electron/config.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const { pickConfigPath, parseConfig, DEFAULT_SERVER_URL } = require('./config');

test('DEFAULT_SERVER_URL aponta para o hostname interno', () => {
  assert.equal(DEFAULT_SERVER_URL, 'http://atende.mafra.sc.gov.br:8059');
});

test('pickConfigPath respeita a precedência: local > resources > userData', () => {
  const paths = ['/local/config.json', '/res/config.json', '/user/config.json'];
  const onlyUser = (p) => p === '/user/config.json';
  assert.equal(pickConfigPath(paths, onlyUser), '/user/config.json');
  const localAndUser = (p) => p === '/local/config.json' || p === '/user/config.json';
  assert.equal(pickConfigPath(paths, localAndUser), '/local/config.json');
  assert.equal(pickConfigPath(paths, () => false), null);
});

test('parseConfig mescla com defaults e tolera JSON inválido', () => {
  const defaults = { serverUrl: DEFAULT_SERVER_URL, printerName: '', totemDisplay: null, tvDisplay: null };
  const merged = parseConfig('{"serverUrl":"http://x:8059","printerName":"Elgin i9"}', defaults);
  assert.equal(merged.serverUrl, 'http://x:8059');
  assert.equal(merged.printerName, 'Elgin i9');
  assert.equal(merged.totemDisplay, null);

  const fallback = parseConfig('not json{', defaults);
  assert.deepEqual(fallback, defaults);

  const empty = parseConfig(null, defaults);
  assert.deepEqual(empty, defaults);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test electron/config.test.js`
Expected: FAIL — `Cannot find module './config'`.

- [ ] **Step 3: Write minimal implementation**

```js
// electron/config.js
// Lógica pura de configuração compartilhada pelos apps Electron (painel e totem).
// Sem dependência de 'electron' ou 'fs' — facilita teste e reuso.

const DEFAULT_SERVER_URL = 'http://atende.mafra.sc.gov.br:8059';

// Retorna o primeiro caminho que existe, na ordem dada. `exists(path) -> bool`.
function pickConfigPath(paths, exists) {
  for (const p of paths) {
    if (exists(p)) return p;
  }
  return null;
}

// Faz o parse do JSON do config.json e mescla com os defaults.
// Qualquer erro de parse (ou entrada vazia) retorna os defaults intactos.
function parseConfig(jsonText, defaults) {
  if (!jsonText) return { ...defaults };
  try {
    const data = JSON.parse(jsonText);
    return { ...defaults, ...data };
  } catch (e) {
    return { ...defaults };
  }
}

module.exports = { DEFAULT_SERVER_URL, pickConfigPath, parseConfig };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test electron/config.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add electron/config.js electron/config.test.js
git commit -m "feat(electron): shared config module (hostname default, path precedence, safe parse)"
```

---

## Task 2: Módulo de atribuição de monitores (TDD)

**Files:**
- Create: `electron/display-layout.js`
- Test: `electron/display-layout.test.js`

Interface: `chooseDisplays({ displays, primaryDisplayId, config })` → `{ totem, tv }`.
- `displays`: array de objetos no formato do Electron (`{ id, bounds }`).
- `primaryDisplayId`: id do monitor primário.
- `config`: pode ter `totemDisplay`/`tvDisplay` (índices na lista `displays`).
- Regras: se os índices do config forem válidos, usa-os. Senão, totem = primário, tv = primeiro não-primário (ou `null` se só houver 1 monitor).

- [ ] **Step 1: Write the failing test**

```js
// electron/display-layout.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const { chooseDisplays } = require('./display-layout');

const d = (id) => ({ id, bounds: { x: 0, y: 0, width: 1920, height: 1080 } });

test('default: totem no primário, tv no não-primário', () => {
  const displays = [d(10), d(20)];
  const r = chooseDisplays({ displays, primaryDisplayId: 10, config: {} });
  assert.equal(r.totem.id, 10);
  assert.equal(r.tv.id, 20);
});

test('um monitor só: tv é null (totem-only)', () => {
  const displays = [d(10)];
  const r = chooseDisplays({ displays, primaryDisplayId: 10, config: {} });
  assert.equal(r.totem.id, 10);
  assert.equal(r.tv, null);
});

test('índices do config sobrescrevem o padrão', () => {
  const displays = [d(10), d(20)];
  const r = chooseDisplays({ displays, primaryDisplayId: 10, config: { totemDisplay: 1, tvDisplay: 0 } });
  assert.equal(r.totem.id, 20);
  assert.equal(r.tv.id, 10);
});

test('índice inválido no config volta ao padrão', () => {
  const displays = [d(10), d(20)];
  const r = chooseDisplays({ displays, primaryDisplayId: 10, config: { totemDisplay: 5, tvDisplay: 9 } });
  assert.equal(r.totem.id, 10);
  assert.equal(r.tv.id, 20);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test electron/display-layout.test.js`
Expected: FAIL — `Cannot find module './display-layout'`.

- [ ] **Step 3: Write minimal implementation**

```js
// electron/display-layout.js
// Função pura: decide qual monitor recebe o totem e qual recebe a TV.
// Recebe dados no formato do módulo `screen` do Electron, mas não importa 'electron'.

function isValidIndex(i, len) {
  return Number.isInteger(i) && i >= 0 && i < len;
}

function chooseDisplays({ displays, primaryDisplayId, config }) {
  const cfg = config || {};

  // 1. Overrides explícitos por índice, quando ambos forem válidos.
  if (isValidIndex(cfg.totemDisplay, displays.length) && isValidIndex(cfg.tvDisplay, displays.length)) {
    return { totem: displays[cfg.totemDisplay], tv: displays[cfg.tvDisplay] };
  }

  // 2. Padrão: totem no primário; tv no primeiro não-primário.
  const totem = displays.find((dsp) => dsp.id === primaryDisplayId) || displays[0];
  const tv = displays.find((dsp) => dsp.id !== totem.id) || null;
  return { totem, tv };
}

module.exports = { chooseDisplays };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test electron/display-layout.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add electron/display-layout.js electron/display-layout.test.js
git commit -m "feat(electron): pure display-layout chooser (totem/tv assignment + config override)"
```

---

## Task 3: App do painel (`main-painel.js`) usando o módulo de config

**Files:**
- Create: `main-painel.js`
- Delete: `main-electron.js`
- Modify: `preload.js` (sem mudança de conteúdo — confirmar que continua válido)

- [ ] **Step 1: Criar `main-painel.js` com a lógica atual + módulo de config + hostname default**

```js
// main-painel.js
const { app, BrowserWindow, Menu, Tray, ipcMain } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { DEFAULT_SERVER_URL, pickConfigPath, parseConfig } = require('./electron/config');

let mainWindow;
let tray;

const DEFAULTS = { serverUrl: DEFAULT_SERVER_URL, printerName: '', totemDisplay: null, tvDisplay: null };
let config = { ...DEFAULTS };

const configFilename = 'config.json';
const userDataConfigPath = path.join(app.getPath('userData'), configFilename);
const appResourcesConfigPath = path.join(process.resourcesPath, configFilename);
const localConfigPath = path.join(path.dirname(process.execPath), configFilename);

function loadConfig() {
  const selected = pickConfigPath(
    [localConfigPath, appResourcesConfigPath, userDataConfigPath],
    fs.existsSync
  );
  if (selected) {
    config = parseConfig(fs.readFileSync(selected, 'utf8'), DEFAULTS);
    console.log(`[Config] serverUrl=${config.serverUrl} (origem: ${selected})`);
  } else {
    config = { ...DEFAULTS };
    console.log(`[Config] Nenhum config.json. Usando padrão: ${config.serverUrl}`);
  }
}

function saveServerUrl(url) {
  try {
    config.serverUrl = url;
    fs.writeFileSync(userDataConfigPath, JSON.stringify(config, null, 2), 'utf8');
    console.log(`[Config] URL salva no AppData: ${url}`);
  } catch (err) {
    console.error('[Config] Falha ao salvar config.json:', err.message);
  }
}

function ssoUrl() {
  const username = os.userInfo().username || process.env.USERNAME || 'OPERADOR';
  return `${config.serverUrl}/dashboard.html?sso_user=${encodeURIComponent(username)}`;
}

function createWindow() {
  loadConfig();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'Mafra Atende - Terminal de Atendimento',
    icon: path.join(__dirname, 'frontend/logo.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  mainWindow.loadURL(ssoUrl());

  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    if (validatedURL.includes('config-servidor.html')) return;
    console.log(`[Web] Falha ao carregar ${validatedURL} (${errorDescription}). Indo para config.`);
    mainWindow.loadFile(path.join(__dirname, 'config-servidor.html'), { query: { failed_url: config.serverUrl } });
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
    return false;
  });
}

ipcMain.on('save-config', (event, url) => {
  saveServerUrl(url);
  if (mainWindow) mainWindow.loadURL(ssoUrl());
});

function createTray() {
  const iconPath = path.join(__dirname, 'frontend/logo.png');
  tray = new Tray(iconPath);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir Painel', click: () => mainWindow.show() },
    { label: 'Sair', click: () => { app.isQuitting = true; app.quit(); } }
  ]));
  tray.setToolTip('Mafra Atende - Terminal');
  tray.on('double-click', () => mainWindow.show());
}

app.whenReady().then(() => {
  createWindow();
  try { createTray(); } catch (err) { console.error('Falha ao criar bandeja:', err.message); }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
```

- [ ] **Step 2: Remover o arquivo antigo**

```bash
git rm main-electron.js
```

- [ ] **Step 3: Verificação de sintaxe**

Run: `node --check main-painel.js`
Expected: sem saída, exit 0 (sintaxe válida).

- [ ] **Step 4: Verificação manual (na máquina Windows com o backend rodando localmente ou via hostname)**

Run: `npm run painel` (após adicionar o script na Task 6; ou `npx electron main-painel.js`)
Expected: abre a janela carregando `dashboard.html`; com o backend offline, cai em `config-servidor.html`. Suíte de testes inalterada continua passando: `npm test`.

- [ ] **Step 5: Commit**

```bash
git add main-painel.js
git rm main-electron.js
git commit -m "refactor(electron): rename painel main, use shared config + hostname default"
```

---

## Task 4: Preload do totem + hook de impressão em `totem.html`

**Files:**
- Create: `preload-totem.js`
- Modify: `frontend/totem.html:679` (a chamada `window.print();`)

- [ ] **Step 1: Criar `preload-totem.js`**

```js
// preload-totem.js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Reaproveitado da tela config-servidor.html (fallback de conexão).
  saveConfig: (url) => ipcRenderer.send('save-config', url),
  // Impressão silenciosa: o main imprime a webContents atual com o @media print da página.
  // Resolve { success, error }.
  printTicket: () => ipcRenderer.invoke('totem-print')
});
```

- [ ] **Step 2: Verificação de sintaxe**

Run: `node --check preload-totem.js`
Expected: exit 0.

- [ ] **Step 3: Ajustar a chamada de impressão em `frontend/totem.html`**

Localize (dentro de `async function imprimir`, logo após preencher o modal de feedback):

```js
                    // Executa a chamada nativa de impressão (dispara silenciosamente se o Chrome estiver no modo quiosque)
                    window.print();
```

Substitua por:

```js
                    // Em Electron (totem) imprime silenciosamente via IPC; no navegador, usa window.print().
                    if (window.electronAPI && window.electronAPI.printTicket) {
                        const r = await window.electronAPI.printTicket();
                        if (!r || !r.success) {
                            document.getElementById('modal-service-name').textContent = 'Erro na impressora';
                        }
                    } else {
                        window.print();
                    }
```

- [ ] **Step 4: Verificação manual**

Abrir `totem.html` num navegador comum (fora do Electron): clicar numa senha ainda chama `window.print()` (diálogo do navegador) — confirma que o fallback não quebrou. O caminho Electron é verificado na Task 5.

- [ ] **Step 5: Commit**

```bash
git add preload-totem.js frontend/totem.html
git commit -m "feat(totem): printTicket bridge with browser fallback"
```

---

## Task 5: App do totem (`main-totem.js`) — duas janelas kiosk + impressão silenciosa + endurecimento

**Files:**
- Create: `main-totem.js`

- [ ] **Step 1: Criar `main-totem.js`**

```js
// main-totem.js
const { app, BrowserWindow, ipcMain, globalShortcut, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { DEFAULT_SERVER_URL, pickConfigPath, parseConfig } = require('./electron/config');
const { chooseDisplays } = require('./electron/display-layout');

const DEFAULTS = { serverUrl: DEFAULT_SERVER_URL, printerName: '', totemDisplay: null, tvDisplay: null };
let config = { ...DEFAULTS };
let totemWindow = null;
let tvWindow = null;

const configFilename = 'config.json';

function loadConfig() {
  const paths = [
    path.join(path.dirname(process.execPath), configFilename),
    path.join(process.resourcesPath, configFilename),
    path.join(app.getPath('userData'), configFilename)
  ];
  const selected = pickConfigPath(paths, fs.existsSync);
  config = selected ? parseConfig(fs.readFileSync(selected, 'utf8'), DEFAULTS) : { ...DEFAULTS };
  console.log(`[Totem] serverUrl=${config.serverUrl} printer=${config.printerName || '(padrão)'} origem=${selected || 'default'}`);
}

// Salva serverUrl vindo da tela de fallback config-servidor.html.
function saveServerUrl(url) {
  try {
    config.serverUrl = url;
    fs.writeFileSync(path.join(app.getPath('userData'), configFilename), JSON.stringify(config, null, 2), 'utf8');
    console.log(`[Totem] URL salva no AppData: ${url}`);
  } catch (err) {
    console.error('[Totem] Falha ao salvar config.json:', err.message);
  }
}

function makeKioskWindow(display, route) {
  const win = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    fullscreen: true,
    kiosk: true,
    frame: false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'frontend/logo.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload-totem.js')
    }
  });

  win.loadURL(`${config.serverUrl}${route}`);
  win.webContents.on('did-fail-load', (event, code, desc, url) => {
    if (url.includes('config-servidor.html')) return;
    console.log(`[Totem] Falha ao carregar ${url} (${desc}). Indo para config.`);
    win.loadFile(path.join(__dirname, 'config-servidor.html'), { query: { failed_url: config.serverUrl } });
  });
  // Relança a janela se o processo de renderização morrer.
  win.webContents.on('render-process-gone', () => {
    if (!app.isQuitting) win.loadURL(`${config.serverUrl}${route}`);
  });
  return win;
}

function createWindows() {
  loadConfig();
  const displays = screen.getAllDisplays();
  const primaryDisplayId = screen.getPrimaryDisplay().id;
  const { totem, tv } = chooseDisplays({ displays, primaryDisplayId, config });

  totemWindow = makeKioskWindow(totem, '/totem.html');

  if (tv) {
    tvWindow = makeKioskWindow(tv, '/painel.html');
  } else {
    console.warn('[Totem] Apenas 1 monitor detectado — rodando em modo totem-only (TV não exibida).');
  }
}

// Fallback de conexão: a tela config-servidor.html chama electronAPI.saveConfig.
ipcMain.on('save-config', (event, url) => {
  saveServerUrl(url);
  if (totemWindow) totemWindow.loadURL(`${config.serverUrl}/totem.html`);
  if (tvWindow) tvWindow.loadURL(`${config.serverUrl}/painel.html`);
});

// Impressão silenciosa da webContents que chamou (a janela do totem).
ipcMain.handle('totem-print', (event) => {
  return new Promise((resolve) => {
    const opts = { silent: true, margins: { marginType: 'none' } };
    if (config.printerName) opts.deviceName = config.printerName;
    event.sender.print(opts, (success, failureReason) => {
      if (!success) console.error('[Totem] Falha de impressão:', failureReason);
      resolve({ success, error: success ? null : failureReason });
    });
  });
});

// Instância única.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (totemWindow) { totemWindow.show(); totemWindow.focus(); }
  });

  app.whenReady().then(() => {
    // Auto-start no login do Windows.
    if (process.platform === 'win32') {
      app.setLoginItemSettings({ openAtLogin: true });
    }
    createWindows();

    // Atalho oculto de administrador para sair do kiosk.
    globalShortcut.register('Control+Shift+Q', () => { app.isQuitting = true; app.quit(); });

    // Re-layout se um segundo monitor for conectado depois (best-effort).
    screen.on('display-added', () => {
      if (!tvWindow && !app.isQuitting) {
        const displays = screen.getAllDisplays();
        const primaryDisplayId = screen.getPrimaryDisplay().id;
        const { tv } = chooseDisplays({ displays, primaryDisplayId, config });
        if (tv) tvWindow = makeKioskWindow(tv, '/painel.html');
      }
    });
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
```

- [ ] **Step 2: Verificação de sintaxe**

Run: `node --check main-totem.js`
Expected: exit 0.

- [ ] **Step 3: Verificação manual (máquina-totem Windows, 2 monitores, backend acessível por hostname)**

Run: `npx electron main-totem.js`
Expected:
- Monitor primário (touch): `totem.html` em fullscreen kiosk, cursor escondido.
- Segundo monitor (HDMI): `painel.html` (Painel TV) em fullscreen.
- Tocar num serviço gera a senha e **imprime direto na Elgin i9 sem diálogo**.
- A TV atualiza a chamada quando uma senha é chamada no painel do atendente.
- `Ctrl+Shift+Q` fecha o app.
- Com só 1 monitor: abre apenas o totem e loga o aviso "modo totem-only".
- Com o backend offline: cai em `config-servidor.html`.

- [ ] **Step 4: Commit**

```bash
git add main-totem.js
git commit -m "feat(totem): dual-screen kiosk app with silent thermal printing + hardening"
```

---

## Task 6: Empacotamento — configs electron-builder, scripts e exemplos de config.json

**Files:**
- Create: `build/painel.json`
- Create: `build/totem.json`
- Create: `build/config-examples/painel.config.json`
- Create: `build/config-examples/totem.config.json`
- Modify: `package.json`

- [ ] **Step 1: Criar `build/painel.json`**

```json
{
  "appId": "com.mafra.atende.painel",
  "productName": "Mafra Atende Painel",
  "copyright": "Copyright © 2026 Prefeitura de Mafra",
  "directories": { "output": "dist/painel" },
  "extraMetadata": { "main": "main-painel.js" },
  "files": [
    "main-painel.js",
    "preload.js",
    "electron/config.js",
    "config-servidor.html",
    "frontend/**/*"
  ],
  "win": { "target": ["msi"], "icon": "frontend/logo.png" },
  "msi": {
    "oneClick": false,
    "perMachine": true,
    "runAfterFinish": true,
    "createDesktopShortcut": true,
    "createStartMenuShortcut": true,
    "shortcutName": "Mafra Atende Painel"
  }
}
```

- [ ] **Step 2: Criar `build/totem.json`**

```json
{
  "appId": "com.mafra.atende.totem",
  "productName": "Mafra Atende Totem",
  "copyright": "Copyright © 2026 Prefeitura de Mafra",
  "directories": { "output": "dist/totem" },
  "extraMetadata": { "main": "main-totem.js" },
  "files": [
    "main-totem.js",
    "preload-totem.js",
    "electron/config.js",
    "electron/display-layout.js",
    "config-servidor.html",
    "frontend/**/*"
  ],
  "win": { "target": ["msi"], "icon": "frontend/logo.png" },
  "msi": {
    "oneClick": false,
    "perMachine": true,
    "runAfterFinish": true,
    "createDesktopShortcut": true,
    "createStartMenuShortcut": true,
    "shortcutName": "Mafra Atende Totem"
  }
}
```

- [ ] **Step 3: Criar exemplos de config.json para GPO**

`build/config-examples/painel.config.json`:

```json
{
  "serverUrl": "http://atende.mafra.sc.gov.br:8059"
}
```

`build/config-examples/totem.config.json`:

```json
{
  "serverUrl": "http://atende.mafra.sc.gov.br:8059",
  "printerName": "Elgin i9",
  "totemDisplay": 0,
  "tvDisplay": 1
}
```

- [ ] **Step 4: Atualizar `package.json` — scripts e remover o bloco `build` inline**

Substituir o bloco `"scripts"` por:

```json
  "scripts": {
    "test": "node --test",
    "painel": "electron main-painel.js",
    "totem": "electron main-totem.js",
    "build-painel": "electron-builder build --win msi --config build/painel.json",
    "build-totem": "electron-builder build --win msi --config build/totem.json"
  },
```

Remover por completo o bloco `"build": { ... }` de nível superior do `package.json` (agora vive em `build/painel.json` e `build/totem.json`). Remover também o campo `"desktop"`/`"build-desktop"` antigos (substituídos pelos scripts acima). Manter `"main": "index.js"` como está (os builds sobrescrevem via `extraMetadata.main`).

- [ ] **Step 5: Verificar que os JSONs são válidos e os testes continuam passando**

Run: `node -e "require('./build/painel.json'); require('./build/totem.json'); require('./build/config-examples/totem.config.json'); console.log('json ok')"`
Expected: imprime `json ok`.

Run: `npm test`
Expected: toda a suíte (incluindo `electron/*.test.js`) passa.

- [ ] **Step 6: Verificação de build (opcional, máquina Windows com toolchain)**

Run: `npm run build-painel` e `npm run build-totem`
Expected: gera `dist/painel/*.msi` e `dist/totem/*.msi`.

- [ ] **Step 7: Commit**

```bash
git add build/ package.json
git commit -m "build(electron): two MSI targets (painel/totem) + GPO config examples"
```

---

## Task 7: Documentação de deploy

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Adicionar uma seção de deploy ao `README.md`**

Acrescente ao final do `README.md`:

```markdown
## Deploy (LAN — Proxmox LXC)

O backend roda num container LXC no Proxmox. Os clientes (painel dos atendentes e
a máquina-totem) são apps Electron que encontram o servidor por **hostname DNS**.

### Servidor (container LXC)
- IP fixo na LAN.
- Backend já escuta em `0.0.0.0:8059` — liberar **8059/tcp** no firewall do container
  (e **6502/tcp** apenas se o cliente legado e-PainelServidor ainda for usado).
- Iniciar: `node backend/index.js` (ou via gerenciador de processo).

### DNS
- Criar um registro **A** no DNS do Active Directory:
  `atende.mafra.sc.gov.br` → IP do container.
- Trocar o IP do container? Atualize só o DNS — nenhum cliente é reconfigurado.

### Clientes (GPO)
- Instalar o MSI apropriado por grupo de máquinas:
  - Atendentes → `Mafra Atende Painel` (`npm run build-painel`).
  - Máquina-totem (2 monitores) → `Mafra Atende Totem` (`npm run build-totem`).
- Distribuir um `config.json` ao lado do executável instalado (via GPO,
  reaproveitando `distribuir-gpo.bat`). Exemplos em `build/config-examples/`:
  - Painel: `{ "serverUrl": "http://atende.mafra.sc.gov.br:8059" }`
  - Totem: inclui `printerName` (nome exato da Elgin i9 no Windows) e os índices
    de monitor `totemDisplay`/`tvDisplay`.
- Fallback manual: a tela `config-servidor.html` aparece se o servidor estiver inacessível.

### Totem (dual-monitor)
- Monitor touch → `totem.html` (retira senha, impressão silenciosa na térmica).
- Monitor HDMI → `painel.html` (Painel TV de chamada).
- Sair do kiosk (admin): `Ctrl+Shift+Q`.
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: LAN deploy guide (DNS, firewall, GPO config, totem dual-monitor)"
```

---

## Notas de verificação final

- `npm test` deve passar com os novos testes `electron/config.test.js` e `electron/display-layout.test.js` somados à suíte existente do backend.
- Os apps Electron (`main-painel.js`, `main-totem.js`) e preloads passam por `node --check` (sintaxe) e verificação manual na máquina-alvo — não há teste unitário de runtime de janela por decisão de YAGNI (a lógica testável foi extraída para `electron/`).
- Nenhuma mudança no backend, nas filas/senhas ou nos endpoints legados.
