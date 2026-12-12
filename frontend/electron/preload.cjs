const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dentalDesktop', {
  shell: 'electron',
  version: '1.0.0',
  printPdf: (bytes) => ipcRenderer.invoke('print-pdf', bytes),
  saveFile: (bytes, filename) => ipcRenderer.invoke('save-file', bytes, filename),
});
