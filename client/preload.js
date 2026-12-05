const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('plink', {
  config: () => ipcRenderer.invoke('config'),
  win: (w) => ipcRenderer.send('win', w),
  shake: () => ipcRenderer.send('shake'),
  version: () => ipcRenderer.invoke('version'),
  onUpdate: (cb) => ipcRenderer.on('update-ready', (_e, v) => cb(v)),
  installUpdate: () => ipcRenderer.send('install-update')
});
