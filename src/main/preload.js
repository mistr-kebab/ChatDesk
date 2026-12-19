const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('chatdesk', {
  setBadge: (count) => ipcRenderer.send('badge', count),
  onTogglePanel: (callback) => ipcRenderer.on('toggle-panel', () => callback()),
});
