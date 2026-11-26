const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  pathOf: file => webUtils.getPathForFile(file),
  send: (ch, arg) => ipcRenderer.send(ch, arg),
  invoke: (ch, arg) => ipcRenderer.invoke(ch, arg),
  on: (ch, fn) => ipcRenderer.on(ch, (_e, arg) => fn(arg)),
});
