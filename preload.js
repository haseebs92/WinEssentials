// The only bridge between the pages and the main process. Channels are allowlisted, so a bug in a page
// (or injected content) can't reach anything the app doesn't deliberately expose.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const SEND = new Set(['copy', 'capture', 'hide', 'keepOpen', 'clear', 'settings', 'menu', 'drop', 'open', 'reveal',
  'check-update', 'install-update', 'capture-done', 'capture-ready', 'vault-window', 'launcher-hide']);
const INVOKE = new Set(['state', 'find', 'icon', 'update-state', 'hotkeys-get', 'hotkeys-set', 'hotkeys-reset', 'hotkeys-pause', 'hotkeys-ext-page']);
const ON = new Set(['data', 'shown', 'hiding', 'update', 'img', 'vault-locked', 'vault-sync', 'vault-changed', 'launcher-shown']);
const isVault = ch => /^vault-[a-z-]+$/.test(ch); // vault-service.js handlers

contextBridge.exposeInMainWorld('api', {
  pathOf: file => webUtils.getPathForFile(file),
  send: (ch, arg) => { if (SEND.has(ch)) ipcRenderer.send(ch, arg); },
  invoke: (ch, arg) => (INVOKE.has(ch) || isVault(ch) ? ipcRenderer.invoke(ch, arg) : Promise.reject(new Error('Blocked channel: ' + ch))),
  on: (ch, fn) => { if (ON.has(ch)) ipcRenderer.on(ch, (_e, arg) => fn(arg)); },
});
