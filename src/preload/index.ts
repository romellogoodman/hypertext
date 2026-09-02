import { contextBridge, ipcRenderer } from 'electron'
import type { HypertextApi, MenuAction, WorkspaceEvent } from '../shared/types'

const api: HypertextApi = {
  getInitialFolder: () => ipcRenderer.invoke('initial-folder'),
  openFolder: (path) => ipcRenderer.invoke('open-folder', path),
  readDir: (path) => ipcRenderer.invoke('read-dir', path),
  readFile: (path) => ipcRenderer.invoke('read-file', path),
  writeFile: (path, content) => ipcRenderer.invoke('write-file', path, content),
  confirmDiscard: (count) => ipcRenderer.sendSync('confirm-discard', count),
  onMenuAction: (callback) => {
    const listener = (_event: unknown, action: MenuAction): void => callback(action)
    ipcRenderer.on('menu-action', listener)
    return () => ipcRenderer.removeListener('menu-action', listener)
  },
  onWorkspaceEvent: (callback) => {
    const listener = (_event: unknown, event: WorkspaceEvent): void => callback(event)
    ipcRenderer.on('workspace-event', listener)
    return () => ipcRenderer.removeListener('workspace-event', listener)
  },
  platform: process.platform
}

contextBridge.exposeInMainWorld('api', api)
