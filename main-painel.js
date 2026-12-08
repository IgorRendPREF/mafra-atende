// main-painel.js
const { app, BrowserWindow, Menu, Tray, ipcMain } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { DEFAULT_SERVER_URL, pickConfigPath, parseConfig, instalarRetry } = require('./electron/config');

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

  instalarRetry(mainWindow, ssoUrl, () => {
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
