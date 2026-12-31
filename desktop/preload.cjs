const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('mmaiDesktop', {
  memoryGB: +((process.argv.find(a => a.startsWith('--mm-memory=')) || '').slice(12)) || 16,
  platform: process.platform, schedule: (group, jobs) => ipcRenderer.invoke('schedule', group, jobs),
  onModelProgress: f => { ipcRenderer.on('model-progress', (_e, p) => f(p)) }, micStatus: () => ipcRenderer.invoke('mic-status'), micSettings: () => ipcRenderer.invoke('mic-settings'),
  micOpen: async (label, data, end) => {
    for (const c of ['mic-data', 'mic-end']) ipcRenderer.removeAllListeners(c)
    ipcRenderer.on('mic-data', (_e, b) => data(b)); ipcRenderer.on('mic-end', (_e, l) => end(l))
    return ipcRenderer.invoke('mic-open', label)
  },
  micBlockers: () => ipcRenderer.invoke('mic-blockers'), soundRecorder: () => ipcRenderer.invoke('sound-recorder'),
  micClose: () => ipcRenderer.invoke('mic-stop'),
  modelStored: id => ipcRenderer.invoke('model-stored', id),
})
