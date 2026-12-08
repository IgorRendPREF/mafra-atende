// preload-totem.js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Reaproveitado da tela config-servidor.html (fallback de conexão).
  saveConfig: (url) => ipcRenderer.send('save-config', url),
  // Impressão silenciosa: o main imprime a webContents atual com o @media print da página.
  // Resolve { success, error }.
  printTicket: () => ipcRenderer.invoke('totem-print')
});
