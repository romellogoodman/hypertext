import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ContextAction, HypertextApi, MenuAction, WorkspaceEvent } from '../shared/types'

const api: HypertextApi = {
  getInitialPath: () => ipcRenderer.invoke('initial-path'),
  inspectPath: (path) => ipcRenderer.invoke('inspect-path', path),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onOpenPath: (callback) => {
    const listener = (_event: unknown, path: string): void => callback(path)
    ipcRenderer.on('open-path', listener)
    return () => ipcRenderer.removeListener('open-path', listener)
  },
  confirmOverwrite: (name) => ipcRenderer.sendSync('confirm-overwrite', name),
  openFolder: (path) => ipcRenderer.invoke('open-folder', path),
  readDir: (path) => ipcRenderer.invoke('read-dir', path),
  readFile: (path) => ipcRenderer.invoke('read-file', path),
  writeFile: (path, content) => ipcRenderer.invoke('write-file', path, content),
  createFile: (path) => ipcRenderer.invoke('create-file', path),
  createDirectory: (path) => ipcRenderer.invoke('create-directory', path),
  renamePath: (from, to) => ipcRenderer.invoke('rename-path', from, to),
  trashPath: (path) => ipcRenderer.invoke('trash-path', path),
  revealInFinder: (path) => ipcRenderer.send('reveal-in-finder', path),
  showContextMenu: (target) => ipcRenderer.send('show-context-menu', target),
  onContextAction: (callback) => {
    const listener = (_event: unknown, action: ContextAction): void => callback(action)
    ipcRenderer.on('context-action', listener)
    return () => ipcRenderer.removeListener('context-action', listener)
  },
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
