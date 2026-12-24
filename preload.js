const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('riplay', {
  probe: (link) => ipcRenderer.invoke('probe', link),
  convert: (options) => ipcRenderer.invoke('convert', options),
  cancel: () => ipcRenderer.invoke('cancel'),
  play: (index) => ipcRenderer.invoke('play', index),
  showFile: (index) => ipcRenderer.invoke('show-file', index),
  openFolder: () => ipcRenderer.invoke('open-folder'),
  readClipboard: () => ipcRenderer.invoke('read-clipboard'),
  copy: (text) => ipcRenderer.invoke('copy', text),
  onProgress: (callback) => ipcRenderer.on('progress', (_e, update) => callback(update)),
});
