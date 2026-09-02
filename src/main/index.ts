import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { join, resolve } from 'path'
import { statSync } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { installMenu } from './menu'
import * as store from './fs'
import { Workspace } from './workspace'

const workspace = new Workspace((event) => {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('workspace-event', event)
})

function createWindow(): void {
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
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow.show())

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// `hypertext <dir>` opens that folder on launch. Positional arguments start
// with the app path when running unpackaged (`electron . <dir>`); switches
// such as --inspect can appear anywhere, so they are dropped before slicing.
function folderFromArgv(): string | null {
  const positional = process.argv.slice(1).filter((arg) => !arg.startsWith('-'))
  if (!app.isPackaged) positional.shift()
  for (const arg of positional) {
    const candidate = resolve(arg)
    try {
      if (statSync(candidate).isDirectory()) return candidate
    } catch {
      // Not a path we can open. Try the next argument.
    }
  }
  return null
}

function registerIpc(): void {
  ipcMain.handle('initial-folder', () => folderFromArgv())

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
    // The index, watcher and git status follow as workspace events.
    workspace.open(root).catch((error) => console.error('workspace', error))
    return { root, entries }
  })

  ipcMain.handle('read-dir', (_event, dir: string) => store.readDir(dir))
  ipcMain.handle('read-file', (_event, file: string) => store.readFile(file))
  ipcMain.handle('write-file', (_event, file: string, content: string) =>
    store.writeFile(file, content)
  )

  // Synchronous on purpose: it is called from `beforeunload`, which cannot await.
  ipcMain.on('confirm-discard', (event, count: number) => {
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

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.romellogoodman.hypertext')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Git commands usually happen in a terminal; catch up when the user returns.
  app.on('browser-window-focus', () => void workspace.refreshGit())

  // Packaged builds get the icon from build/icon.icns; in development the
  // Dock would otherwise show Electron's own icon.
  if (is.dev && process.platform === 'darwin') app.dock?.setIcon(icon)

  installMenu()
  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
