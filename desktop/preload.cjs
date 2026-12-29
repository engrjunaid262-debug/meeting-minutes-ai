const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('mmaiDesktop', {
  platform: process.platform, schedule: (group, jobs) => ipcRenderer.invoke('schedule', group, jobs),
  onModelProgress: f => { ipcRenderer.on('model-progress', (_e, p) => f(p)) }, micStatus: () => ipcRenderer.invoke('mic-status'), micSettings: () => ipcRenderer.invoke('mic-settings'),
  modelStored: id => ipcRenderer.invoke('model-stored', id),
})
