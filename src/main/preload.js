const { contextBridge, ipcRenderer } = require('electron');
// Loader view only: receives progress milestones from main.
contextBridge.exposeInMainWorld('chatdesk', {
  onProgress: (cb) => ipcRenderer.on('loader-progress', (_e, data) => cb(data)),
});
