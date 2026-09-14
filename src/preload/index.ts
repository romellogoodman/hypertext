import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  ChangeAction,
  CliOpenRequest,
  CommitAction,
  ContextAction,
  HypertextApi,
  MenuAction,
  TabAction,
  WorkspaceEvent,
  IndentAction
} from '../shared/types'
import type { SearchDone, SearchFileResult } from '../shared/search'
import type { Settings } from '../shared/settings'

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
  newWindow: (folder) => ipcRenderer.invoke('new-window', folder),
  openFolderInNewWindow: () => ipcRenderer.invoke('open-folder-in-new-window'),
  onSettingsChanged: (callback) => {
    const listener = (_event: unknown, settings: Settings): void => callback(settings)
    ipcRenderer.on('settings-changed', listener)
    return () => ipcRenderer.removeListener('settings-changed', listener)
  },
  recentFolders: () => ipcRenderer.invoke('recent-folders'),
  readDir: (path) => ipcRenderer.invoke('read-dir', path),
  readFile: (path) => ipcRenderer.invoke('read-file', path),
  writeFile: (path, content) => ipcRenderer.invoke('write-file', path, content),
  saveAs: (defaultPath, content) => ipcRenderer.invoke('save-as', defaultPath, content),
  createFile: (path) => ipcRenderer.invoke('create-file', path),
  createDirectory: (path) => ipcRenderer.invoke('create-directory', path),
  renamePath: (from, to) => ipcRenderer.invoke('rename-path', from, to),
  trashPath: (path) => ipcRenderer.invoke('trash-path', path),
  revealInFinder: (path) => ipcRenderer.send('reveal-in-finder', path),
  search: (request) => ipcRenderer.send('search', request),
  cancelSearch: (id) => ipcRenderer.send('search-cancel', id),
  onSearchResults: (callback) => {
    const listener = (_event: unknown, batch: { id: number; files: SearchFileResult[] }): void =>
      callback(batch)
    ipcRenderer.on('search-results', listener)
    return () => ipcRenderer.removeListener('search-results', listener)
  },
  onSearchDone: (callback) => {
    const listener = (_event: unknown, done: SearchDone): void => callback(done)
    ipcRenderer.on('search-done', listener)
    return () => ipcRenderer.removeListener('search-done', listener)
  },
  replaceInFiles: (request) => ipcRenderer.invoke('replace-in-files', request),
  confirmReplace: (matches, files) => ipcRenderer.sendSync('confirm-replace', matches, files),
  showContextMenu: (target) => ipcRenderer.send('show-context-menu', target),
  showTabMenu: (target) => ipcRenderer.send('show-tab-menu', target),
  onTabAction: (callback) => {
    const listener = (_event: unknown, action: TabAction): void => callback(action)
    ipcRenderer.on('tab-action', listener)
    return () => ipcRenderer.removeListener('tab-action', listener)
  },
  openFileDialog: () => ipcRenderer.invoke('open-file-dialog'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  updateSettings: (patch) => ipcRenderer.invoke('update-settings', patch),
  formatText: (request) => ipcRenderer.invoke('format-text', request),
  getSettingsPath: () => ipcRenderer.invoke('get-settings-path'),
  showIndentMenu: (current) => ipcRenderer.send('show-indent-menu', current),
  onIndentAction: (callback) => {
    const listener = (_event: unknown, action: IndentAction): void => callback(action)
    ipcRenderer.on('indent-action', listener)
    return () => ipcRenderer.removeListener('indent-action', listener)
  },
  writeBackup: (path, content) => ipcRenderer.invoke('write-backup', path, content),
  deleteBackup: (path) => ipcRenderer.invoke('delete-backup', path),
  listBackups: () => ipcRenderer.invoke('list-backups'),
  onFlushBackups: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on('flush-backups', listener)
    return () => ipcRenderer.removeListener('flush-backups', listener)
  },
  backupsFlushed: () => ipcRenderer.send('backups-flushed'),
  launchedFromCli: () => ipcRenderer.invoke('launched-from-cli'),
  rendererReady: () => ipcRenderer.send('renderer-ready'),
  onCliOpen: (callback) => {
    const listener = (_event: unknown, request: CliOpenRequest): void => callback(request)
    ipcRenderer.on('cli-open', listener)
    return () => ipcRenderer.removeListener('cli-open', listener)
  },
  cliOpened: (id, opened) => ipcRenderer.send('cli-opened', id, opened),
  reportOpenPaths: (paths) => ipcRenderer.send('open-paths', paths),
  installCli: () => ipcRenderer.invoke('install-cli'),
  setDefaultEditor: () => ipcRenderer.invoke('set-default-editor'),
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
  gitRefresh: () => ipcRenderer.send('git-refresh'),
  gitWorkingDiff: (path, oldPath) => ipcRenderer.invoke('git-working-diff', path, oldPath),
  gitLog: (skip, limit) => ipcRenderer.invoke('git-log', skip, limit),
  gitCommitDetail: (sha) => ipcRenderer.invoke('git-commit-detail', sha),
  gitCommitFile: (sha, path, oldPath) => ipcRenderer.invoke('git-commit-file', sha, path, oldPath),
  gitCommit: (message, paths) => ipcRenderer.invoke('git-commit', message, paths),
  gitUndoCommit: () => ipcRenderer.invoke('git-undo-commit'),
  gitResetToCommit: (sha) => ipcRenderer.invoke('git-reset-to-commit', sha),
  gitDiscard: (changes) => ipcRenderer.invoke('git-discard', changes),
  gitPush: () => ipcRenderer.invoke('git-push'),
  gitPull: () => ipcRenderer.invoke('git-pull'),
  gitFetch: () => ipcRenderer.invoke('git-fetch'),
  gitBranches: () => ipcRenderer.invoke('git-branches'),
  gitCheckout: (branch) => ipcRenderer.invoke('git-checkout', branch),
  gitCreateBranch: (name) => ipcRenderer.invoke('git-create-branch', name),
  gitRemoteInfo: () => ipcRenderer.invoke('git-remote-info'),
  gitIgnore: (pattern) => ipcRenderer.invoke('git-ignore', pattern),
  showChangeMenu: (target) => ipcRenderer.send('show-change-menu', target),
  onChangeAction: (callback) => {
    const listener = (_event: unknown, action: ChangeAction): void => callback(action)
    ipcRenderer.on('change-action', listener)
    return () => ipcRenderer.removeListener('change-action', listener)
  },
  showCommitMenu: (target) => ipcRenderer.send('show-commit-menu', target),
  onCommitAction: (callback) => {
    const listener = (_event: unknown, action: CommitAction): void => callback(action)
    ipcRenderer.on('commit-action', listener)
    return () => ipcRenderer.removeListener('commit-action', listener)
  },
  platform: process.platform
}

contextBridge.exposeInMainWorld('api', api)
