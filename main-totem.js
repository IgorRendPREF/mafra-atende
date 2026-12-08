// main-totem.js
const { app, BrowserWindow, ipcMain, globalShortcut, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { DEFAULT_SERVER_URL, pickConfigPath, parseConfig, instalarRetry } = require('./electron/config');
const { chooseDisplays } = require('./electron/display-layout');

// Libera o áudio sem exigir um gesto do usuário (a TV roda sem ninguém clicar).
// Com isso o AudioContext da Web Audio API nasce "running" e o painel anuncia no load.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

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
      autoplayPolicy: 'no-user-gesture-required',
      preload: path.join(__dirname, 'preload-totem.js')
    }
  });

  win.loadURL(`${config.serverUrl}${route}`);
  instalarRetry(win, () => `${config.serverUrl}${route}`, () => {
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
  totemWindow.on('closed', () => { totemWindow = null; });

  if (tv) {
    tvWindow = makeKioskWindow(tv, '/painel.html');
    tvWindow.on('closed', () => { tvWindow = null; });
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
        if (tv) {
          tvWindow = makeKioskWindow(tv, '/painel.html');
          tvWindow.on('closed', () => { tvWindow = null; });
        }
      }
    });
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
