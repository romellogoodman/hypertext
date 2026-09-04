import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { basename, join, resolve } from 'path'
import { statSync } from 'fs'
import { writeFile } from 'fs/promises'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { installMenu } from './menu'
import * as store from './fs'
import { log } from './log'
import { Workspace } from './workspace'
import { showContextMenu, showIndentMenu, showTabMenu } from './contextMenu'
import { getSettings, loadSettings, settingsPath, updateSettings } from './settings'
import { formatText } from './format'
import { deleteBackup, listBackups, writeBackup } from './backups'
import { installCli } from './cliInstall'
import { startCliServer } from './cliServer'
import { addRecent, existingRecentFolders, loadRecent } from './recent'
import { registerViewerScheme, serveViewerFiles } from './viewerProtocol'
import {
  cancelSearch,
  replaceInFiles,
  runSearch,
  shutdownSearch,
  type ReplaceRequest
} from './search'
import type { SearchRequest } from '../shared/search'
import type { FormatRequest } from '../shared/types'

const workspace = new Workspace((event) => {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('workspace-event', event)
})

function createWindow(): BrowserWindow {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 400,
    show: false,
    backgroundColor: '#1e1e1e',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 13 },
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // The preload only uses contextBridge, ipcRenderer, and webUtils, all
      // available to sandboxed preloads. Costs about 50 ms of load time.
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow.show())

  // Hot exit: before the window goes, give the renderer one chance to write
  // its last backups (see backups.ts). The second close, after `flushed`,
  // proceeds normally. A stuck renderer cannot hold the window for more than
  // a moment.
  let flushed = false
  mainWindow.on('close', (event) => {
    if (flushed) return
    event.preventDefault()
    const finish = (): void => {
      if (flushed) return
      flushed = true
      ipcMain.removeListener('backups-flushed', onFlushed)
      if (!mainWindow.isDestroyed()) mainWindow.close()
    }
    const onFlushed = (message: Electron.IpcMainEvent): void => {
      if (message.sender === mainWindow.webContents) finish()
    }
    ipcMain.on('backups-flushed', onFlushed)
    setTimeout(finish, 1500)
    mainWindow.webContents.send('flush-backups')
  })
  mainWindow.on('closed', () => {
    if (quitting) app.quit()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return mainWindow
}

function windowForRequests(): BrowserWindow {
  return BrowserWindow.getAllWindows()[0] ?? createWindow()
}

// `hypertext <dir or file>` opens that path on launch. Positional arguments
// start with the app path when running unpackaged (`electron . <dir>`);
// switches such as --inspect can appear anywhere, so they are dropped first.
function pathFromArgv(argv = process.argv, cwd = process.cwd()): string | null {
  const positional = argv.slice(1).filter((arg) => !arg.startsWith('-'))
  if (!app.isPackaged) positional.shift()
  for (const arg of positional) {
    const candidate = resolve(cwd, arg)
    try {
      statSync(candidate)
      return candidate
    } catch {
      // Not a path we can open. Try the next argument.
    }
  }
  return null
}

// macOS hands us paths through `open-file` (Dock drops, Finder's Open With).
// Before the window exists they are held here and picked up at boot.
let pendingPath: string | null = null

app.on('open-file', (event, filePath) => {
  event.preventDefault()
  const win = BrowserWindow.getAllWindows()[0]
  if (win) {
    win.webContents.send('open-path', filePath)
    win.focus()
  } else {
    pendingPath = filePath
  }
})

function kindOf(target: string): 'directory' | 'file' | null {
  try {
    return statSync(target).isDirectory() ? 'directory' : 'file'
  } catch {
    return null
  }
}

// Native confirmation. HYPERTEXT_AUTO_CONFIRM=1 (the smoke test) picks the
// first button without showing anything, since Playwright cannot drive
// native dialogs.
async function confirm(
  win: BrowserWindow | null,
  options: Electron.MessageBoxOptions & { buttons: string[] }
): Promise<boolean> {
  if (process.env.HYPERTEXT_AUTO_CONFIRM) return true
  const result = win
    ? await dialog.showMessageBox(win, options)
    : await dialog.showMessageBox(options)
  return result.response === 0
}

function registerIpc(): void {
  ipcMain.handle('save-as', async (event, defaultPath: string, content: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    let target: string | undefined
    if (process.env.HYPERTEXT_AUTO_CONFIRM && process.env.HYPERTEXT_SAVE_AS_PATH) {
      target = process.env.HYPERTEXT_SAVE_AS_PATH
    } else {
      const options: Electron.SaveDialogOptions = { defaultPath, showsTagField: false }
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return null
      target = result.filePath
    }
    const resolved = store.allowPath(target)
    await writeFile(resolved, content, 'utf8')
    return resolved
  })
  ipcMain.handle('create-file', (_event, file: string) => store.createFile(file))
  ipcMain.handle('create-directory', (_event, dir: string) => store.createDirectory(dir))
  ipcMain.handle('rename-path', (_event, from: string, to: string) => store.renamePath(from, to))
  ipcMain.handle('trash-path', async (event, target: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const resolved = store.insideRoot(target)
    const name = basename(resolved)
    const ok = await confirm(win, {
      type: 'warning',
      buttons: ['Move to Trash', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      message: `Delete '${name}'?`,
      detail: 'You can restore it from the Trash.'
    })
    if (!ok) return false
    try {
      await shell.trashItem(resolved)
    } catch {
      const permanent = await confirm(win, {
        type: 'warning',
        buttons: ['Delete Permanently', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message: `The Trash is not available. Delete '${name}' permanently?`
      })
      if (!permanent) return false
      await store.removePath(resolved)
    }
    return true
  })
  ipcMain.on('reveal-in-finder', (_event, target: string) => shell.showItemInFolder(target))
  ipcMain.on('search', (event, request: SearchRequest) => {
    const root = workspace.currentRoot
    if (!root) return
    void runSearch(event.sender, root, workspace.currentFiles, request)
  })
  ipcMain.on('search-cancel', (_event, id: number) => cancelSearch(id))
  ipcMain.handle('replace-in-files', (_event, request: ReplaceRequest) => {
    const root = workspace.currentRoot
    if (!root) return 0
    for (const rel of request.paths) store.insideRoot(join(root, rel))
    return replaceInFiles(root, request)
  })
  ipcMain.on('confirm-replace', (event, matches: number, files: number) => {
    if (process.env.HYPERTEXT_AUTO_CONFIRM) {
      event.returnValue = true
      return
    }
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.MessageBoxSyncOptions = {
      type: 'question',
      buttons: ['Replace', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      message: `Replace ${matches} ${matches === 1 ? 'occurrence' : 'occurrences'} across ${files} ${files === 1 ? 'file' : 'files'}?`,
      detail: 'Open files are changed in the editor and saved. Other files are rewritten on disk.'
    }
    const choice = win
      ? dialog.showMessageBoxSync(win, options)
      : dialog.showMessageBoxSync(options)
    event.returnValue = choice === 0
  })
  ipcMain.on('show-context-menu', (event, target) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) showContextMenu(win, target)
  })
  ipcMain.on('show-tab-menu', (event, target) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) showTabMenu(win, target)
  })
  ipcMain.handle('get-settings', () => getSettings())
  ipcMain.handle('update-settings', (_event, patch) => updateSettings(patch))
  ipcMain.handle('format-text', (_event, request: FormatRequest) => {
    if (!request || typeof request.text !== 'string' || typeof request.name !== 'string') {
      throw new Error('Bad format request')
    }
    const path = request.path === null ? null : store.insideRoot(String(request.path))
    return formatText({ ...request, path })
  })
  ipcMain.handle('write-backup', (_event, target: string, content: string) => {
    if (typeof target !== 'string' || typeof content !== 'string') return
    return writeBackup(target, content)
  })
  ipcMain.handle('delete-backup', (_event, target: string) => deleteBackup(String(target)))
  ipcMain.handle('list-backups', async () => {
    const backups = await listBackups()
    for (const backup of backups) {
      if (!backup.path.startsWith('untitled:')) store.allowPath(backup.path)
    }
    return backups
  })
  ipcMain.handle('get-settings-path', () => store.allowPath(settingsPath()))
  ipcMain.handle('launched-from-cli', () => process.argv.includes('--from-cli'))
  ipcMain.handle('install-cli', async () => {
    const bundle = app.isPackaged
      ? resolve(app.getPath('exe'), '../../..')
      : '/Applications/hypertext.app'
    const result = await installCli(bundle)
    return result.note ? `Installed ${result.path}. ${result.note}` : `Installed ${result.path}`
  })
  ipcMain.on('show-indent-menu', (event, current) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) showIndentMenu(win, current)
  })
  ipcMain.handle('open-file-dialog', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (process.env.HYPERTEXT_AUTO_CONFIRM && process.env.HYPERTEXT_OPEN_FILE_PATH) {
      return store.allowPath(process.env.HYPERTEXT_OPEN_FILE_PATH)
    }
    const options: Electron.OpenDialogOptions = { properties: ['openFile'] }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return store.allowPath(result.filePaths[0])
  })

  ipcMain.handle('initial-path', () => {
    const path = pendingPath ?? pathFromArgv()
    pendingPath = null
    return path
  })
  ipcMain.handle('inspect-path', (_event, target: string) => kindOf(target))

  ipcMain.handle('open-folder', async (event, requested?: string) => {
    let dir = requested
    if (!dir) {
      const win = BrowserWindow.fromWebContents(event.sender)
      const options: Electron.OpenDialogOptions = {
        properties: ['openDirectory', 'createDirectory']
      }
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options)
      if (result.canceled || result.filePaths.length === 0) return null
      dir = result.filePaths[0]
    }
    const root = store.setRoot(dir)
    const entries = await store.readDir(root)
    void addRecent(root).then(installMenu)
    // The index, watcher and git status follow as workspace events.
    workspace.open(root).catch((error) => log('workspace', error))
    return { root, entries }
  })

  ipcMain.handle('recent-folders', () => existingRecentFolders())
  ipcMain.handle('read-dir', (_event, dir: string) => store.readDir(dir))
  ipcMain.handle('read-file', (_event, file: string) => store.readFile(file))
  ipcMain.handle('write-file', (_event, file: string, content: string) =>
    store.writeFile(file, content)
  )

  ipcMain.on('confirm-overwrite', (event, name: string) => {
    if (process.env.HYPERTEXT_AUTO_CONFIRM) {
      event.returnValue = 'overwrite'
      return
    }
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.MessageBoxSyncOptions = {
      type: 'warning',
      buttons: ['Overwrite', 'Reload from Disk', 'Cancel'],
      defaultId: 2,
      cancelId: 2,
      message: `${name} has changed on disk since you opened it.`,
      detail: 'Overwrite keeps your edits and replaces the file. Reload discards your edits.'
    }
    const choice = win
      ? dialog.showMessageBoxSync(win, options)
      : dialog.showMessageBoxSync(options)
    event.returnValue = (['overwrite', 'reload', 'cancel'] as const)[choice]
  })

  // Synchronous on purpose: it is called from `beforeunload`, which cannot await.
  ipcMain.on('confirm-discard', (event, count: number) => {
    if (process.env.HYPERTEXT_AUTO_CONFIRM) {
      event.returnValue = true
      return
    }
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.MessageBoxSyncOptions = {
      type: 'warning',
      buttons: ['Discard Changes', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: count === 1 ? '1 file has unsaved changes.' : `${count} files have unsaved changes.`,
      detail: 'Your changes will be lost if you close without saving.'
    }
    const choice = win
      ? dialog.showMessageBoxSync(win, options)
      : dialog.showMessageBoxSync(options)
    event.returnValue = choice === 0
  })
}

// Automated runs (scripts/smoke.mjs) point this at a scratch directory so they
// never touch the real settings, which live in localStorage under userData.
if (process.env.HYPERTEXT_USER_DATA)
  app.setPath('userData', resolve(process.env.HYPERTEXT_USER_DATA))

// One app per user data directory. A second launch (Finder's Open With, a
// plain `open -a`, or the binary run again) hands its arguments to the
// first and exits. The `hypertext` command uses the socket in cliServer.ts
// instead, which also carries line numbers, --wait and standard input.
// Images and PDFs reach the renderer through this scheme (viewerProtocol.ts).
registerViewerScheme()

const primary = app.requestSingleInstanceLock()
if (!primary) app.quit()
app.on('second-instance', (_event, argv, cwd) => {
  const win = windowForRequests()
  if (win.isMinimized()) win.restore()
  win.focus()
  const target = pathFromArgv(argv, cwd)
  if (target) win.webContents.send('open-path', target)
})

app.whenReady().then(async () => {
  if (!primary) return
  electronApp.setAppUserModelId('com.romellogoodman.hypertext')
  await Promise.all([loadRecent(), loadSettings()])

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Git commands usually happen in a terminal; catch up when the user returns.
  app.on('browser-window-focus', () => workspace.refreshGitOnFocus())

  // Packaged builds get the icon from build/icon.icns; in development the
  // Dock would otherwise show Electron's own icon.
  if (is.dev && process.platform === 'darwin') app.dock?.setIcon(icon)

  installMenu()
  registerIpc()
  serveViewerFiles()
  startCliServer(windowForRequests)
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Cmd+Q closes the window first; preventing that close (to flush backups)
// cancels the quit, so the window's `closed` handler finishes it.
let quitting = false
app.on('before-quit', () => {
  quitting = true
})

app.on('will-quit', () => shutdownSearch())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
