const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('plink', {
  config: () => ipcRenderer.invoke('config'),
  win: (w) => ipcRenderer.send('win', w),
  shake: () => ipcRenderer.send('shake'),
  setNativeTheme: (t) => ipcRenderer.send('native-theme', t),
  openDoom: () => ipcRenderer.send('open-doom'),
  tracks: () => ipcRenderer.invoke('tracks'),
  version: () => ipcRenderer.invoke('version'),
  onUpdate: (cb) => ipcRenderer.on('update-ready', (_e, v) => cb(v)),
  onUpdateStatus: (cb) => ipcRenderer.on('update-status', (_e, t) => cb(t)),
  checkUpdate: () => ipcRenderer.send('check-update'),
  installUpdate: () => ipcRenderer.send('install-update')
});
