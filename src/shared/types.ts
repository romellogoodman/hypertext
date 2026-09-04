// Types shared by main, preload and renderer. Keep this file free of runtime
// imports so every tsconfig can include it.

import type { CommandId } from './commands'
import type { SearchDone, SearchFileResult, SearchOptions, SearchRequest } from './search'
import type { Settings } from './settings'

export interface DirEntry {
  name: string
  path: string
  isDirectory: boolean
}

export interface OpenFolderResult {
  root: string
  entries: DirEntry[]
}

/** Menu items send their command id to the renderer. */
export type MenuAction = CommandId

export type GitFileStatus =
  'modified' | 'added' | 'untracked' | 'deleted' | 'renamed' | 'conflict' | 'ignored'

export interface GitEntry {
  /** Relative to the root, forward slashes. A trailing slash means a whole directory. */
  path: string
  status: GitFileStatus
}

export interface GitState {
  repo: boolean
  branch: string | null
  ahead: number
  behind: number
  entries: GitEntry[]
}

/** Pushed from main whenever the open folder changes underneath the app. */
export type WorkspaceEvent =
  | { type: 'index'; root: string; files: string[] }
  | { type: 'changed'; root: string; dirs: string[] }
  | { type: 'files-changed'; root: string; paths: string[] }
  | { type: 'git'; root: string; state: GitState }

export type PathKind = 'directory' | 'file'

/** What to do about a save when the file changed on disk since it was loaded. */
export type OverwriteChoice = 'overwrite' | 'reload' | 'cancel'

/** What was right-clicked in the tree. */
export interface ContextTarget {
  path: string
  isDirectory: boolean
  isRoot: boolean
}

/** A recently opened folder, for the command bar's `~` picker. */
export interface RecentFolder {
  path: string
  /** The path with the home directory shortened to `~`. */
  display: string
}

/** One unsaved buffer kept across quits. `path` is a file path or `untitled:Name`. */
export interface Backup {
  path: string
  content: string
  savedAt: number
}

/** What the `hypertext` command asked for, classified by main (see cliServer.ts). */
export interface CliOpenRequest {
  id: number
  paths: Array<{
    path: string
    kind: 'directory' | 'file' | 'missing'
    line?: number
    column?: number
  }>
  /** Text piped on standard input, to open as an untitled buffer. */
  untitled: string | null
  reveal: boolean
}

export type IndentAction =
  'spaces-2' | 'spaces-4' | 'spaces-8' | 'tabs' | 'convert-to-spaces' | 'convert-to-tabs' | 'detect'

/** A right-clicked tab. */
export interface TabTarget {
  path: string
  groupId: string
}

export interface TabAction {
  action: 'close' | 'close-others' | 'close-right' | 'close-all'
  path: string
  groupId: string
}

/** Context-menu choices that the renderer has to act on (the rest main handles). */
export interface ContextAction {
  action: 'new-file' | 'new-folder' | 'rename' | 'delete' | 'find-in-folder'
  /** For new-file/new-folder: the parent directory. Otherwise the target. */
  path: string
}

/** The bridge the preload script exposes as `window.api`. */
/** One Format Document call. `path` is null for an untitled buffer; `name` then carries an extension for the parser. */
export interface FormatRequest {
  path: string | null
  name: string
  text: string
  tabSize: number
  insertSpaces: boolean
}

export type FormatOutcome = { formatted: string } | { skipped: 'ignored' | 'unsupported' }

export interface HypertextApi {
  /** Path passed on the command line or handed over by the OS before the window existed. */
  getInitialPath(): Promise<string | null>
  /** Whether a path is a directory, a file, or missing. */
  inspectPath(path: string): Promise<PathKind | null>
  /** Absolute path of a File dropped onto the window. */
  pathForFile(file: File): string
  /** Paths the OS asks us to open while running (Dock drops, Open With). */
  onOpenPath(callback: (path: string) => void): () => void
  /** Synchronous native dialog for saving over a file that changed on disk. */
  confirmOverwrite(name: string): OverwriteChoice
  /** Open a folder. With no argument, shows the native picker. Returns null if cancelled. */
  openFolder(path?: string): Promise<OpenFolderResult | null>
  /** Recently opened folders that still exist, newest first. */
  recentFolders(): Promise<RecentFolder[]>
  readDir(path: string): Promise<DirEntry[]>
  readFile(path: string): Promise<string>
  writeFile(path: string, content: string): Promise<void>
  /**
   * Native save dialog, then write. Returns the chosen path, or null if
   * cancelled. A path outside the open folder is allowed and remembered.
   */
  saveAs(defaultPath: string, content: string): Promise<string | null>
  createFile(path: string): Promise<void>
  createDirectory(path: string): Promise<void>
  renamePath(from: string, to: string): Promise<void>
  /** Confirms, then moves to the Trash. False if the user cancelled. */
  trashPath(path: string): Promise<boolean>
  revealInFinder(path: string): void
  /** Start a search; results stream to onSearchResults, then onSearchDone. */
  search(request: SearchRequest): void
  cancelSearch(id: number): void
  onSearchResults(callback: (batch: { id: number; files: SearchFileResult[] }) => void): () => void
  onSearchDone(callback: (done: SearchDone) => void): () => void
  /** Rewrite closed files on disk. Returns how many changed. */
  replaceInFiles(request: {
    query: string
    options: SearchOptions
    replacement: string
    paths: string[]
  }): Promise<number>
  confirmReplace(matches: number, files: number): boolean
  showContextMenu(target: ContextTarget): void
  showTabMenu(target: TabTarget): void
  onTabAction(callback: (action: TabAction) => void): () => void
  /** Native open dialog for a single file anywhere. Null if cancelled. */
  openFileDialog(): Promise<string | null>
  getSettings(): Promise<Settings>
  updateSettings(patch: Partial<Settings>): Promise<Settings>
  /** Prettier, run in main. Rejects with the first line of a syntax error. */
  formatText(request: FormatRequest): Promise<FormatOutcome>
  /** Absolute path of settings.json, allowed for opening as a tab. */
  getSettingsPath(): Promise<string>
  /** Native popup for the status bar's indentation item. */
  showIndentMenu(current: { insertSpaces: boolean; tabSize: number }): void
  onIndentAction(callback: (action: IndentAction) => void): () => void
  /** Hot exit: unsaved buffers mirrored under userData/backups. */
  writeBackup(path: string, content: string): Promise<void>
  deleteBackup(path: string): Promise<void>
  listBackups(): Promise<Backup[]>
  /** Main asks for a last backup write before the window closes; answer with `backupsFlushed`. */
  onFlushBackups(callback: () => void): () => void
  backupsFlushed(): void
  /** True when the app was started by the `hypertext` command, which sends what to open. */
  launchedFromCli(): Promise<boolean>
  /** The renderer has booted and can take `cli-open` requests. */
  rendererReady(): void
  onCliOpen(callback: (request: CliOpenRequest) => void): () => void
  cliOpened(id: number, opened: string[]): void
  /** Every open tab path, whenever the set changes (`--wait` watches it). */
  reportOpenPaths(paths: string[]): void
  /** Put the `hypertext` command on PATH. Resolves to a message for the status bar. */
  installCli(): Promise<string>
  onContextAction(callback: (action: ContextAction) => void): () => void
  /** Synchronous native dialog. True means the user chose to discard unsaved changes. */
  confirmDiscard(count: number): boolean
  /** Subscribe to app-menu actions. Returns an unsubscribe function. */
  onMenuAction(callback: (action: MenuAction) => void): () => void
  /** Subscribe to file index, directory change, and git status updates. */
  onWorkspaceEvent(callback: (event: WorkspaceEvent) => void): () => void
  platform: NodeJS.Platform
}
