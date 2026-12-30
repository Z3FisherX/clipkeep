import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi, Snapshot } from '../shared/contracts';
const api: DesktopApi = {
  testProxy: () => ipcRenderer.invoke('clip:test-proxy'),
  quickGroup: input => ipcRenderer.invoke('clip:quick-group', input),
  readClipboard: () => ipcRenderer.invoke('clip:clipboard-read'),
  getQuickShortcut: () => ipcRenderer.invoke('clip:shortcut-get'),
  setQuickShortcut: enabled => ipcRenderer.invoke('clip:shortcut-set', enabled),
  onQuickPaste: listener => {
    const handler = () => listener();
    ipcRenderer.on('clip:quick-paste', handler);
    return () => ipcRenderer.removeListener('clip:quick-paste', handler);
  },
  storage: () => ipcRenderer.invoke('clip:storage'), cleanRecovery: input => ipcRenderer.invoke('clip:recovery-clean', input),
  deleteOutputs: input => ipcRenderer.invoke('clip:outputs-delete', input), relinkTask: input => ipcRenderer.invoke('clip:task-relink', input),
  openHelp: input => ipcRenderer.invoke('clip:help', input), selectTool: input => ipcRenderer.invoke('clip:tool-select', input),
  maintenance: input => ipcRenderer.invoke('clip:maintenance', input), exportDiagnostics: () => ipcRenderer.invoke('clip:diagnostics'),
  enqueue: input => ipcRenderer.invoke('clip:enqueue', input),
  taskAction: input => ipcRenderer.invoke('clip:task-action', input),
  preferences: input => ipcRenderer.invoke('clip:preferences', input),
  history: input => ipcRenderer.invoke('clip:history', input),
  taskFile: input => ipcRenderer.invoke('clip:task-file', input),
  cancelInspection: () => ipcRenderer.invoke('clip:cancel-inspection'),
  snapshot: () => ipcRenderer.invoke('clip:snapshot'),
  checkTools: () => ipcRenderer.invoke('clip:tools'),
  retryInDirectory: id => ipcRenderer.invoke('clip:retry-directory', id),
  chooseDirectory: () => ipcRenderer.invoke('clip:directory'),
  inspectPlaylist: input => ipcRenderer.invoke('clip:playlist', input),
  inspect: input => ipcRenderer.invoke('clip:inspect', input),
  start: input => ipcRenderer.invoke('clip:start', input),
  retry: input => ipcRenderer.invoke('clip:retry', input),
  cancel: () => ipcRenderer.invoke('clip:cancel'),
  openFolder: () => ipcRenderer.invoke('clip:folder'),
  openVideo: input => ipcRenderer.invoke('clip:video', input),
  login: input => ipcRenderer.invoke('clip:login', input),
  openAccess: input => ipcRenderer.invoke('clip:access', input),
  clearAccess: input => ipcRenderer.invoke('clip:access-clear', input),
  onChange: callback => {
    const handler = (_event: Electron.IpcRendererEvent, state: Snapshot) => callback(state);
    ipcRenderer.on('clip:change', handler);
    return () => ipcRenderer.removeListener('clip:change', handler);
  },
};
contextBridge.exposeInMainWorld('desktop', api);
