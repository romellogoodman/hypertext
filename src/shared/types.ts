// Types shared by main, preload and renderer. Keep this file free of runtime
// imports so every tsconfig can include it.

import type { CommandId } from './commands'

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
  | { type: 'git'; root: string; state: GitState }

/** The bridge the preload script exposes as `window.api`. */
export interface HypertextApi {
  /** Folder passed on the command line (`hypertext <dir>`), if any. */
  getInitialFolder(): Promise<string | null>
  /** Open a folder. With no argument, shows the native picker. Returns null if cancelled. */
  openFolder(path?: string): Promise<OpenFolderResult | null>
  readDir(path: string): Promise<DirEntry[]>
  readFile(path: string): Promise<string>
  writeFile(path: string, content: string): Promise<void>
  /** Synchronous native dialog. True means the user chose to discard unsaved changes. */
  confirmDiscard(count: number): boolean
  /** Subscribe to app-menu actions. Returns an unsubscribe function. */
  onMenuAction(callback: (action: MenuAction) => void): () => void
  /** Subscribe to file index, directory change, and git status updates. */
  onWorkspaceEvent(callback: (event: WorkspaceEvent) => void): () => void
  platform: NodeJS.Platform
}
