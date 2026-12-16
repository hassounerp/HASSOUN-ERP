const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('hsFS', {
  backup: t => ipcRenderer.invoke('hs-backup', t),
  backupSync: t => ipcRenderer.sendSync('hs-backup-sync', t),
  latest: () => ipcRenderer.invoke('hs-latest'),
  openFolder: () => ipcRenderer.invoke('hs-open-folder'),
  loadSync: () => ipcRenderer.sendSync('hs-store-load-sync'),
  persistSync: payload => ipcRenderer.sendSync('hs-store-save-sync', payload),
  encStatus: () => ipcRenderer.invoke('hs-enc-status'),
  setEncPass: pw => ipcRenderer.invoke('hs-enc-set', pw),
  latestInfo: () => ipcRenderer.invoke('hs-latest-info'),
  restoreEnc: pw => ipcRenderer.invoke('hs-restore-enc', pw),
  apiConfigGet: () => ipcRenderer.invoke('hs-api-config-get'),
  apiConfigSet: baseUrl => ipcRenderer.invoke('hs-api-config-set', baseUrl),
  apiLogin: credentials => ipcRenderer.invoke('hs-api-login', credentials),
  apiRequest: request => ipcRenderer.invoke('hs-api-request', request),
  apiLogout: () => ipcRenderer.invoke('hs-api-logout')
});
