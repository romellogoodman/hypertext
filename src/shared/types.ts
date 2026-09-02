// Types shared by main, preload and renderer. Keep this file free of runtime
// imports so every tsconfig can include it.

export interface DirEntry {
  name: string
  path: string
  isDirectory: boolean
}

export interface OpenFolderResult {
  root: string
  entries: DirEntry[]
}

export type MenuAction =
  'open-folder' | 'save' | 'refresh' | 'close-tab' | 'next-tab' | 'previous-tab' | 'toggle-sidebar'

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
  platform: NodeJS.Platform
}
