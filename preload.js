const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('riplay', {
  probe: (link, inList) => ipcRenderer.invoke('probe', link, inList),
  checkLinks: (text) => ipcRenderer.invoke('check-links', text),
  checkTrim: (start, end) => ipcRenderer.invoke('check-trim', start, end),
  convert: (options) => ipcRenderer.invoke('convert', options),
  cancel: () => ipcRenderer.invoke('cancel'),
  play: (index) => ipcRenderer.invoke('play', index),
  showFile: (index) => ipcRenderer.invoke('show-file', index),
  rename: (index, name) => ipcRenderer.invoke('rename', index, name),
  recent: () => ipcRenderer.invoke('recent'),
  playRecent: (index) => ipcRenderer.invoke('play-recent', index),
  showRecent: (index) => ipcRenderer.invoke('show-recent', index),
  openFolder: () => ipcRenderer.invoke('open-folder'),
  readClipboard: () => ipcRenderer.invoke('read-clipboard'),
  copy: (text) => ipcRenderer.invoke('copy', text),
  onProgress: (callback) => ipcRenderer.on('progress', (_e, update) => callback(update)),
});
