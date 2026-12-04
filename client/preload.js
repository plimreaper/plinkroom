const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('plink', {
  config: () => ipcRenderer.invoke('config'),
  win: (w) => ipcRenderer.send('win', w),
  shake: () => ipcRenderer.send('shake')
});
