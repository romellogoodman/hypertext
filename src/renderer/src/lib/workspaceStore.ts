import { useSyncExternalStore } from 'react'
import type { DirEntry, GitFileStatus } from '@shared/types'
import { type DirGitStatus, GitDecorations, NO_GIT } from './git'

// Git status and per-directory change counters live here instead of in
// React context. A git refresh touches every tree node when it flows through
// context; with per-node subscriptions returning primitives, only the nodes
// whose own value changed re-render.
class WorkspaceStore {
  git: GitDecorations = NO_GIT
  private dirVersions = new Map<string, number>()
  private fileVersions = new Map<string, number>()
  private listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setGit(git: GitDecorations): void {
    this.git = git
    this.emit()
  }

  bumpDirs(dirs: string[]): void {
    for (const dir of dirs) this.dirVersions.set(dir, (this.dirVersions.get(dir) ?? 0) + 1)
    this.emit()
  }

  dirVersion(path: string): number {
    return this.dirVersions.get(path) ?? 0
  }

  /** A file changed on disk. Viewers showing it reload; nothing else subscribes. */
  bumpFiles(paths: string[]): void {
    for (const path of paths) this.fileVersions.set(path, (this.fileVersions.get(path) ?? 0) + 1)
    this.emit()
  }

  fileVersion(path: string): number {
    return this.fileVersions.get(path) ?? 0
  }

  reset(): void {
    this.git = NO_GIT
    this.dirVersions = new Map()
    this.fileVersions = new Map()
    this.emit()
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }
}

export const workspaceStore = new WorkspaceStore()

export function useFileGitStatus(rel: string): GitFileStatus | null {
  return useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.git.fileStatus(rel))
}

export function useDirGitStatus(rel: string): DirGitStatus | null {
  return useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.git.dirStatus(rel))
}

/** Combined change counter for a directory and the folders folded into its row. */
export function useDirVersions(path: string, folded: DirEntry[]): number {
  return useSyncExternalStore(workspaceStore.subscribe, () => {
    let sum = workspaceStore.dirVersion(path)
    for (const entry of folded) sum += workspaceStore.dirVersion(entry.path)
    return sum
  })
}

export function useGit(): GitDecorations {
  return useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.git)
}

/** How many times a file has changed on disk since the folder opened. */
export function useFileVersion(path: string): number {
  return useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.fileVersion(path))
}
