'use strict';
/* EnvForge preload — A.R.J. Narrow, explicit bridge only. */
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('envForge', {
  snapshot: () => ipcRenderer.invoke('ef:snapshot'),
  editor: () => ipcRenderer.invoke('ef:editor'),
  systemd: () => ipcRenderer.invoke('ef:systemd'),
  reveal: (source, name, file) => ipcRenderer.invoke('ef:reveal', { source, name, file }),
  planEdit: req => ipcRenderer.invoke('ef:plan-edit', req),
  planImport: req => ipcRenderer.invoke('ef:plan-import', req),
  planRestore: req => ipcRenderer.invoke('ef:plan-restore', req),
  confirmPlan: token => ipcRenderer.invoke('ef:confirm-plan', { token }),
  cancelPlan: token => ipcRenderer.invoke('ef:cancel-plan', { token }),
  settingsGet: () => ipcRenderer.invoke('ef:settings-get'),
  settingsSet: s => ipcRenderer.invoke('ef:settings-set', s),
  exportReport: kind => ipcRenderer.invoke('ef:export', { kind }),
  openGithub: () => ipcRenderer.invoke('ef:open-github'),
  openLink: url => ipcRenderer.invoke('ef:open-link', { url }),
});
