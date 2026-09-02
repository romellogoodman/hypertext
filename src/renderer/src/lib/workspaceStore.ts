import { useSyncExternalStore } from 'react'
import type { GitFileStatus } from '@shared/types'
import { GitDecorations, NO_GIT } from './git'

// Git status and per-directory change counters live here instead of in
// React context. A git refresh touches every tree node when it flows through
// context; with per-node subscriptions returning primitives, only the nodes
// whose own value changed re-render.
class WorkspaceStore {
  git: GitDecorations = NO_GIT
  private dirVersions = new Map<string, number>()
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

  reset(): void {
    this.git = NO_GIT
    this.dirVersions = new Map()
    this.emit()
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }
}

export const workspaceStore = new WorkspaceStore()

export function useGitStatus(rel: string, isDirectory: boolean): GitFileStatus | null {
  return useSyncExternalStore(workspaceStore.subscribe, () =>
    isDirectory ? workspaceStore.git.dirStatus(rel) : workspaceStore.git.fileStatus(rel)
  )
}

export function useDirVersion(path: string): number {
  return useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.dirVersion(path))
}

export function useGit(): GitDecorations {
  return useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.git)
}
