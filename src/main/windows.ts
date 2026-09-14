import { app, BrowserWindow, ipcMain, shell, type WebContents } from 'electron'
import { promises as fs, statSync } from 'fs'
import { join, resolve } from 'path'
import { is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import iconDev from '../../resources/icon-dev.png?asset'
import { COMMANDS } from '../shared/commands'
import * as store from './fs'
import { log } from './log'
import { recentFolders } from './recent'
import { Workspace } from './workspace'

// Every window is one folder (or none) with its own Workspace: watcher, file
// index, git status. This module owns the windows: creating them, routing
// a path from the OS or the command line to the right one, and remembering
// which folders were open so the next launch brings them all back.

export interface AppWindow {
  win: BrowserWindow
  workspace: Workspace
  /** The folder the renderer has opened, set by the open-folder handler. */
  root: string | null
  /** What the window was created to open; the renderer asks for it at boot. */
  initialPath: string | null
  /** The `hypertext` command will say what to open; the renderer waits for it. */
  awaitingCli: boolean
  /** Resolves once the renderer has booted and installed its listeners. */
  ready: Promise<WebContents>
  markReady: () => void
}

const windows = new Map<number, AppWindow>()

// Control-only accelerators (Ctrl with no Cmd), parsed from the command
// list. macOS consumes Control+letter as a Cocoa text-editing key binding
// before Chromium makes a DOM keydown, so these reach neither a renderer
// keydown listener nor the native menu; before-input-event is the one place
// they surface. Deriving them here means the next Control-only shortcut is
// handled the moment it is added to the list.
const CONTROL_ONLY_SHORTCUTS = COMMANDS.filter(
  (command) =>
    command.accelerator?.includes('Ctrl') &&
    !command.accelerator.includes('Cmd') &&
    !command.accelerator.includes('Command')
).map((command) => {
  const parts = command.accelerator!.split('+')
  return {
    id: command.id,
    key: parts[parts.length - 1].toLowerCase(),
    shift: parts.includes('Shift'),
    alt: parts.includes('Alt') || parts.includes('Option')
  }
})

// Cmd+Q closes the windows first; preventing a close (to flush backups)
// cancels the quit, so the last window's `closed` handler finishes it. The
// session file is left alone while quitting so it keeps the full set.
let quitting = false
app.on('before-quit', () => {
  quitting = true
})

ipcMain.on('renderer-ready', (event) => windowFor(event.sender)?.markReady())

export function allWindows(): AppWindow[] {
  return [...windows.values()]
}

export function windowFor(sender: WebContents): AppWindow | null {
  return windows.get(sender.id) ?? null
}

export function workspaceFor(sender: WebContents): Workspace {
  const entry = windowFor(sender)
  if (!entry) throw new Error('No window for this request')
  return entry.workspace
}

/** The window whose folder contains `file`, if any. */
export function windowContaining(file: string): AppWindow | null {
  const root = store.rootContaining(file)
  return root === null ? null : (allWindows().find((entry) => entry.root === root) ?? null)
}

/** The renderer of `win`, once it has booted and can take a request. */
export function whenReady(win: BrowserWindow): Promise<WebContents> {
  const entry = windows.get(win.webContents.id)
  return entry ? entry.ready : Promise.resolve(win.webContents)
}

export function focus(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  app.focus({ steal: true })
}

/** Record the folder `sender` opened, for routing and the session file. */
export function setWindowRoot(sender: WebContents, root: string): void {
  const entry = windowFor(sender)
  if (!entry) return
  entry.root = root
  entry.workspace.open(root).catch((error) => log('workspace', error))
  void saveSession()
}

export interface CreateOptions {
  initialPath?: string | null
  awaitingCli?: boolean
}

export function createWindow(options: CreateOptions = {}): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 400,
    show: false,
    backgroundColor: '#1e1e1e',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 13 },
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon: is.dev ? iconDev : icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // The preload only uses contextBridge, ipcRenderer, and webUtils, all
      // available to sandboxed preloads. Costs about 50 ms of load time.
      sandbox: true
    }
  })
  const contents = win.webContents
  const id = contents.id

  let markReady = (): void => {}
  const ready = new Promise<WebContents>((resolveReady) => {
    markReady = (): void => resolveReady(contents)
  })
  const entry: AppWindow = {
    win,
    workspace: new Workspace((event) => {
      if (!contents.isDestroyed()) contents.send('workspace-event', event)
    }),
    root: null,
    initialPath: options.initialPath ?? null,
    awaitingCli: options.awaitingCli ?? false,
    ready,
    markReady
  }
  windows.set(id, entry)

  win.on('ready-to-show', () => win.show())

  // Dispatch Control-only shortcuts from here, the one layer macOS lets them
  // reach (see CONTROL_ONLY_SHORTCUTS). preventDefault also stops the native
  // menu from firing them a second time where it otherwise would. Cmd-based
  // accelerators reach the page and stay with the menu, or the renderer for
  // Cmd+B. We match but never preventDefault a non-shortcut Control combo, so
  // Monaco's own Ctrl+A/E/K editing bindings pass through untouched.
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.control || input.meta) return
    const key = input.key.toLowerCase()
    const match = CONTROL_ONLY_SHORTCUTS.find(
      (shortcut) =>
        shortcut.key === key && shortcut.shift === input.shift && shortcut.alt === input.alt
    )
    if (!match) return
    event.preventDefault()
    contents.send('menu-action', match.id)
  })

  // Hot exit: before the window goes, give the renderer one chance to write
  // its last backups (see backups.ts). The second close, after `flushed`,
  // proceeds normally. A stuck renderer cannot hold the window for more than
  // a moment.
  let flushed = false
  win.on('close', (event) => {
    if (flushed) return
    event.preventDefault()
    const finish = (): void => {
      if (flushed) return
      flushed = true
      ipcMain.removeListener('backups-flushed', onFlushed)
      if (!win.isDestroyed()) win.close()
    }
    const onFlushed = (message: Electron.IpcMainEvent): void => {
      if (message.sender === contents) finish()
    }
    ipcMain.on('backups-flushed', onFlushed)
    setTimeout(finish, 1500)
    contents.send('flush-backups')
  })
  win.on('closed', () => {
    windows.delete(id)
    store.clearRoot(id)
    void entry.workspace.close()
    if (quitting) app.quit()
    else void saveSession()
  })

  contents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

function kindOf(target: string): 'directory' | 'file' | null {
  try {
    return statSync(target).isDirectory() ? 'directory' : 'file'
  } catch {
    return null
  }
}

/** A window showing nothing and expecting nothing: the natural home for the next folder. */
function emptyWindow(): AppWindow | null {
  const focused = BrowserWindow.getFocusedWindow()
  const candidates = allWindows().filter(
    (entry) => !entry.root && !entry.initialPath && !entry.awaitingCli
  )
  return candidates.find((entry) => entry.win === focused) ?? candidates[0] ?? null
}

function send(entry: AppWindow, target: string): void {
  void entry.ready.then((contents) => {
    if (!contents.isDestroyed()) contents.send('open-path', target)
  })
  focus(entry.win)
}

/**
 * Open a path from the OS or a second launch in the window it belongs to.
 * A folder goes to the window already showing it, else an empty window,
 * else a new one. A file goes to the window whose folder contains it, else
 * the focused window as a loose tab; with no window at all, a new window
 * opens the file's folder around it. A missing path lands in the focused
 * window, whose renderer says so.
 */
export function openPathInWindow(target: string): void {
  const path = resolve(target)
  const kind = kindOf(path)
  if (kind === 'directory') {
    const showing = allWindows().find((entry) => entry.root === path)
    if (showing) return focus(showing.win)
    const empty = emptyWindow()
    if (empty) return send(empty, path)
    createWindow({ initialPath: path })
    return
  }
  if (kind === 'file') store.allowPath(path)
  const focused = BrowserWindow.getFocusedWindow()
  const entry =
    (kind === 'file' ? windowContaining(path) : null) ??
    (focused ? windowFor(focused.webContents) : null) ??
    allWindows()[0] ??
    null
  if (entry) send(entry, path)
  else createWindow({ initialPath: path })
}

/**
 * The window a `hypertext` request should land in: for a folder, the same
 * rules as openPathInWindow; for files alone, the window holding them, else
 * the focused one. Returns a window whose renderer may still be booting.
 */
export function windowForCli(paths: string[]): BrowserWindow {
  const dir = paths.find((path) => kindOf(path) === 'directory')
  if (dir !== undefined) {
    const showing = allWindows().find((entry) => entry.root === resolve(dir))
    if (showing) return showing.win
    const empty = emptyWindow()
    if (empty) return empty.win
    return createWindow({ awaitingCli: true })
  }
  const focused = BrowserWindow.getFocusedWindow()
  const holder = paths.map(windowContaining).find((entry) => entry !== null)
  const entry = holder ?? (focused ? windowFor(focused.webContents) : null) ?? allWindows()[0]
  return entry?.win ?? createWindow({ awaitingCli: true })
}

// The folders open at the last quit, so a launch reopens every window. The
// file lives in userData beside the recent list. It is missing on the first
// run after this feature arrived, where the newest recent folder stands in
// for the old single "last folder".
function sessionFile(): string {
  return join(app.getPath('userData'), 'open-windows.json')
}

export async function loadSession(): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(sessionFile(), 'utf8'))
    return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string') : []
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return recentFolders().slice(0, 1)
    return []
  }
}

export async function saveSession(): Promise<void> {
  if (quitting) return
  const roots = allWindows().flatMap((entry) => (entry.root ? [entry.root] : []))
  try {
    await fs.writeFile(sessionFile(), JSON.stringify(roots), 'utf8')
  } catch (error) {
    log('session save failed', error)
  }
}
