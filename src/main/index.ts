import { app, shell, BrowserWindow, ipcMain, dialog, type WebContents } from 'electron'
import { basename, join, resolve, sep } from 'path'
import { statSync } from 'fs'
import { writeFile } from 'fs/promises'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import iconDev from '../../resources/icon-dev.png?asset'
import { installMenu } from './menu'
import * as store from './fs'
import {
  allWindows,
  createWindow,
  loadSession,
  openPathInWindow,
  setWindowRoot,
  windowFor,
  windowForCli,
  workspaceFor
} from './windows'
import * as git from './git'
import {
  showChangeMenu,
  showCommitMenu,
  showContextMenu,
  showIndentMenu,
  showTabMenu
} from './contextMenu'
import { getSettings, loadSettings, settingsPath, updateSettings } from './settings'
import { formatText } from './format'
import { deleteBackup, listBackups, writeBackup } from './backups'
import { installCli, installedBundle } from './cliInstall'
import { defaultEditor, describeTypes, summarizeDefaultEditor } from './defaultEditor'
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
import type { ChangeTarget, CommitTarget, FormatRequest, GitChange } from '../shared/types'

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
// Before the app is ready they are held here and routed at boot.
let pendingPath: string | null = null
let booted = false

app.on('open-file', (event, filePath) => {
  event.preventDefault()
  if (booted) openPathInWindow(filePath)
  else pendingPath = filePath
})

/** The app bundle to point the command line and Launch Services at: this one when packaged, the installed copy in development. */
function appBundle(): string {
  return app.isPackaged ? resolve(app.getPath('exe'), '../../..') : installedBundle()
}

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

/** The sender's open repository root, for git handlers. */
function repoRoot(sender: WebContents): string {
  const workspace = workspaceFor(sender)
  const root = workspace.currentRoot
  if (!root) throw new Error('No folder is open')
  if (!workspace.gitDir) throw new Error('This folder is not a git repository')
  return root
}

function checkSha(sha: unknown): string {
  if (typeof sha !== 'string' || !/^[0-9a-f]{4,40}$/i.test(sha)) throw new Error('Bad commit id')
  return sha
}

/** A root-relative path from the renderer, checked like any file operation. */
function checkRel(sender: WebContents, root: string, rel: unknown): string {
  if (typeof rel !== 'string' || !rel) throw new Error('Bad path')
  store.insideRoot(sender, join(root, rel))
  return rel
}

// Git errors carry a sentence for the status bar; Electron forwards only
// the message, prefixed with the class name, so plain Errors travel best.
async function gitCall<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error), { cause: error })
  }
}

function registerGitIpc(): void {
  ipcMain.on('git-refresh', (event) => void workspaceFor(event.sender).refreshGit())
  ipcMain.handle('git-working-diff', (event, rel: string, oldPath?: string) =>
    gitCall(() => {
      const root = repoRoot(event.sender)
      return git.workingDiff(
        root,
        checkRel(event.sender, root, rel),
        oldPath === undefined ? undefined : checkRel(event.sender, root, oldPath)
      )
    })
  )
  ipcMain.handle('git-log', (event, skip: number, limit: number) =>
    gitCall(() =>
      git.log(
        repoRoot(event.sender),
        Math.max(0, Number(skip) || 0),
        Math.min(500, Number(limit) || 100)
      )
    )
  )
  ipcMain.handle('git-commit-detail', (event, sha: string) =>
    gitCall(() => git.commitDetail(repoRoot(event.sender), checkSha(sha)))
  )
  ipcMain.handle('git-commit-file', (event, sha: string, rel: string, oldPath?: string) =>
    gitCall(() => {
      const root = repoRoot(event.sender)
      return git.commitFileDiff(
        root,
        checkSha(sha),
        checkRel(event.sender, root, rel),
        oldPath === undefined ? undefined : checkRel(event.sender, root, oldPath)
      )
    })
  )
  ipcMain.handle('git-commit', (event, message: string, paths: string[]) =>
    gitCall(async () => {
      const root = repoRoot(event.sender)
      if (!Array.isArray(paths)) throw new Error('Bad path list')
      const sha = await git.commit(
        root,
        String(message),
        paths.map((rel) => checkRel(event.sender, root, rel))
      )
      void workspaceFor(event.sender).refreshGit()
      return sha
    })
  )
  ipcMain.handle('git-undo-commit', (event) =>
    gitCall(async () => {
      const workspace = workspaceFor(event.sender)
      const root = repoRoot(event.sender)
      const win = BrowserWindow.fromWebContents(event.sender)
      if (workspace.currentGit.changes.length > 0) {
        const ok = await confirm(win, {
          type: 'warning',
          buttons: ['Undo Commit', 'Cancel'],
          defaultId: 0,
          cancelId: 1,
          message: 'Undo the last commit?',
          detail:
            'You have changes in progress. Its changes come back as working changes alongside them.'
        })
        if (!ok) throw new Error('Undo cancelled')
      }
      const message = await git.undoCommit(root)
      void workspace.refreshGit()
      return message
    })
  )
  ipcMain.handle('git-reset-to-commit', (event, sha: string) =>
    gitCall(async () => {
      const workspace = workspaceFor(event.sender)
      const root = repoRoot(event.sender)
      const id = checkSha(sha)
      const win = BrowserWindow.fromWebContents(event.sender)
      const ok = await confirm(win, {
        type: 'warning',
        buttons: ['Reset', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message: `Reset the branch to ${id.slice(0, 7)}?`,
        detail:
          'Commits after it leave the branch and their changes become working changes. Nothing is deleted from disk.'
      })
      if (!ok) return false
      await git.resetToCommit(root, id)
      void workspace.refreshGit()
      return true
    })
  )
  ipcMain.handle('git-discard', (event, changes: GitChange[]) =>
    gitCall(async () => {
      const workspace = workspaceFor(event.sender)
      const root = repoRoot(event.sender)
      if (!Array.isArray(changes) || changes.length === 0) return false
      for (const change of changes) {
        checkRel(event.sender, root, change.path)
        if (change.oldPath !== undefined) checkRel(event.sender, root, change.oldPath)
      }
      const win = BrowserWindow.fromWebContents(event.sender)
      const ok = await confirm(win, {
        type: 'warning',
        buttons: ['Discard', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message:
          changes.length === 1
            ? `Discard changes to '${basename(changes[0].path)}'?`
            : `Discard changes to ${changes.length} files?`,
        detail: 'Untracked files go to the Trash. Edits to tracked files cannot be restored.'
      })
      if (!ok) return false
      await git.discard(root, changes, (file) => shell.trashItem(file))
      void workspace.refreshGit()
      return true
    })
  )
  ipcMain.handle('git-push', (event) =>
    gitCall(async () => {
      const workspace = workspaceFor(event.sender)
      const message = await git.push(repoRoot(event.sender), workspace.currentGit)
      void workspace.refreshGit()
      return { message }
    })
  )
  ipcMain.handle('git-pull', (event) =>
    gitCall(async () => {
      const workspace = workspaceFor(event.sender)
      const message = await git.pull(repoRoot(event.sender), workspace.currentGit)
      void workspace.refreshGit()
      return { message }
    })
  )
  ipcMain.handle('git-fetch', (event) =>
    gitCall(async () => {
      const message = await git.fetch(repoRoot(event.sender))
      void workspaceFor(event.sender).refreshGit()
      return { message }
    })
  )
  ipcMain.handle('git-branches', (event) => gitCall(() => git.branches(repoRoot(event.sender))))
  ipcMain.handle('git-checkout', (event, branch: string) =>
    gitCall(async () => {
      if (typeof branch !== 'string' || !branch || branch.startsWith('-'))
        throw new Error('Bad branch name')
      await git.checkout(repoRoot(event.sender), branch)
      void workspaceFor(event.sender).refreshGit()
    })
  )
  ipcMain.handle('git-create-branch', (event, name: string) =>
    gitCall(async () => {
      if (typeof name !== 'string' || !name.trim() || name.startsWith('-'))
        throw new Error('Bad branch name')
      await git.createBranch(repoRoot(event.sender), name.trim())
      void workspaceFor(event.sender).refreshGit()
    })
  )
  ipcMain.handle('git-remote-info', (event) =>
    gitCall(() => git.remoteInfo(repoRoot(event.sender)))
  )
  ipcMain.handle('git-ignore', (event, pattern: string) =>
    gitCall(async () => {
      if (typeof pattern !== 'string' || !pattern.trim() || pattern.includes('\n'))
        throw new Error('Bad pattern')
      await git.ignore(repoRoot(event.sender), pattern.trim())
      void workspaceFor(event.sender).refreshGit()
    })
  )
  ipcMain.on('show-change-menu', (event, target: ChangeTarget) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const root = store.rootOf(event.sender)
    if (win && root) showChangeMenu(win, root, target)
  })
  ipcMain.on('show-commit-menu', (event, target: CommitTarget) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) showCommitMenu(win, target)
  })
}

function registerIpc(): void {
  registerGitIpc()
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
  ipcMain.handle('create-file', (event, file: string) => store.createFile(event.sender, file))
  ipcMain.handle('create-directory', (event, dir: string) =>
    store.createDirectory(event.sender, dir)
  )
  ipcMain.handle('rename-path', (event, from: string, to: string) =>
    store.renamePath(event.sender, from, to)
  )
  ipcMain.handle('trash-path', async (event, target: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const resolved = store.insideRoot(event.sender, target)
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
      await store.removePath(event.sender, resolved)
    }
    return true
  })
  ipcMain.on('reveal-in-finder', (_event, target: string) => shell.showItemInFolder(target))
  ipcMain.on('search', (event, request: SearchRequest) => {
    const workspace = workspaceFor(event.sender)
    const root = workspace.currentRoot
    if (!root) return
    void runSearch(event.sender, root, workspace.currentFiles, request)
  })
  ipcMain.on('search-cancel', (event, id: number) => cancelSearch(event.sender, id))
  ipcMain.handle('replace-in-files', (event, request: ReplaceRequest) => {
    const root = store.rootOf(event.sender)
    if (!root) return 0
    for (const rel of request.paths) store.insideRoot(event.sender, join(root, rel))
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
    if (win) showContextMenu(win, store.rootOf(event.sender), target)
  })
  ipcMain.on('show-tab-menu', (event, target) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) showTabMenu(win, store.rootOf(event.sender), target)
  })
  ipcMain.handle('get-settings', () => getSettings())
  ipcMain.handle('update-settings', async (event, patch) => {
    const settings = await updateSettings(patch)
    // The other windows follow; the sender takes the result of this call.
    for (const entry of allWindows()) {
      if (entry.win.webContents !== event.sender && !entry.win.isDestroyed())
        entry.win.webContents.send('settings-changed', settings)
    }
    return settings
  })
  ipcMain.handle('format-text', (event, request: FormatRequest) => {
    if (!request || typeof request.text !== 'string' || typeof request.name !== 'string') {
      throw new Error('Bad format request')
    }
    const path = request.path === null ? null : store.insideRoot(event.sender, String(request.path))
    return formatText(store.rootOf(event.sender), { ...request, path })
  })
  ipcMain.handle('write-backup', (_event, target: string, content: string) => {
    if (typeof target !== 'string' || typeof content !== 'string') return
    return writeBackup(target, content)
  })
  ipcMain.handle('delete-backup', (_event, target: string) => deleteBackup(String(target)))
  // Each window restores the backups of files in its folder. Untitled
  // buffers and files outside every window's folder go to the oldest window,
  // so nothing is restored twice and nothing is dropped.
  ipcMain.handle('list-backups', async (event) => {
    const backups = await listBackups()
    const entries = allWindows()
    const mine = entries.find((entry) => entry.win.webContents === event.sender)
    const oldest = entries[0]
    const folderOf = (entry: (typeof entries)[number]): string | null =>
      entry.root ??
      (entry.initialPath && kindOf(entry.initialPath) === 'directory' ? entry.initialPath : null)
    const owner = (target: string): (typeof entries)[number] | undefined => {
      if (target.startsWith('untitled:')) return oldest
      const holder = entries.find((entry) => {
        const folder = folderOf(entry)
        return folder !== null && (target === folder || target.startsWith(folder + sep))
      })
      return holder ?? oldest
    }
    const claimed = backups.filter((backup) => mine !== undefined && owner(backup.path) === mine)
    for (const backup of claimed) {
      if (!backup.path.startsWith('untitled:')) store.allowPath(backup.path)
    }
    return claimed
  })
  ipcMain.handle('get-settings-path', () => store.allowPath(settingsPath()))
  ipcMain.handle('launched-from-cli', (event) => windowFor(event.sender)?.awaitingCli ?? false)
  ipcMain.handle('install-cli', async () => {
    const result = await installCli(appBundle())
    return result.note ? `Installed ${result.path}. ${result.note}` : `Installed ${result.path}`
  })
  ipcMain.handle('set-default-editor', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const bundle = appBundle()
    const before = await defaultEditor(bundle, 'check')
    const elsewhere = before.filter((type) => !type.ours)
    if (elsewhere.length === 0) return summarizeDefaultEditor(before)
    const ok = await confirm(win, {
      type: 'question',
      buttons: ['Make Default', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      message: 'Make hypertext the default editor?',
      detail: `Double-clicking these kinds of file will open hypertext: ${describeTypes(elsewhere)}. Get Info in Finder changes any of them back.`
    })
    if (!ok) return null
    return summarizeDefaultEditor(await defaultEditor(bundle, 'set'))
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

  // What this window should open at boot: its folder again after a reload,
  // else what it was created for.
  ipcMain.handle('initial-path', (event) => {
    const entry = windowFor(event.sender)
    return entry?.root ?? entry?.initialPath ?? null
  })
  // A path the renderer got from the OS (a drop, or open-path). Files become
  // openable as loose tabs from any window, the way a dialog pick does.
  ipcMain.handle('inspect-path', (_event, target: string) => {
    const kind = kindOf(target)
    if (kind === 'file') store.allowPath(target)
    return kind
  })
  ipcMain.handle('new-window', (_event, folder?: string) => {
    createWindow({ initialPath: typeof folder === 'string' ? folder : null })
  })
  ipcMain.handle('open-folder-in-new-window', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory']
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return
    createWindow({ initialPath: result.filePaths[0] })
  })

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
    const root = store.setRoot(event.sender, dir)
    const entries = await store.readDir(event.sender, root)
    void addRecent(root).then(installMenu)
    // The index, watcher and git status follow as workspace events.
    setWindowRoot(event.sender, root)
    return { root, entries }
  })

  ipcMain.handle('recent-folders', () => existingRecentFolders())
  ipcMain.handle('read-dir', (event, dir: string) => store.readDir(event.sender, dir))
  ipcMain.handle('read-file', (event, file: string) => store.readFile(event.sender, file))
  ipcMain.handle('write-file', (event, file: string, content: string) =>
    store.writeFile(event.sender, file, content)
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
  const target = pathFromArgv(argv, cwd)
  if (target) openPathInWindow(target)
  else {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    } else createWindow()
  }
})

app.whenReady().then(async () => {
  if (!primary) return
  electronApp.setAppUserModelId('com.romellogoodman.hypertext')
  await Promise.all([loadRecent(), loadSettings()])

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Git commands usually happen in a terminal; catch up when the user returns.
  app.on('browser-window-focus', (_event, win) => {
    windowFor(win.webContents)?.workspace.refreshGitOnFocus()
  })

  // Packaged builds get the icon from build/icon.icns. Development runs show
  // the graph-paper variant so a dev window and the installed app can be
  // told apart in the Dock (without it the Dock shows Electron's own icon).
  if (is.dev && process.platform === 'darwin') app.dock?.setIcon(iconDev)

  installMenu()
  registerIpc()
  serveViewerFiles()
  startCliServer(windowForCli)

  // Started by the `hypertext` command: one window, and the command says
  // what goes in it. Otherwise every folder from the last session comes
  // back, and a path from argv or Finder opens on top of them.
  if (process.argv.includes('--from-cli')) {
    createWindow({ awaitingCli: true })
  } else {
    const launched = pathFromArgv() ?? pendingPath
    pendingPath = null
    const session = launched ? [] : await loadSession()
    for (const root of session) createWindow({ initialPath: root })
    if (launched) openPathInWindow(launched)
    else if (session.length === 0) createWindow()
  }
  booted = true

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('will-quit', () => shutdownSearch())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
