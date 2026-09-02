import { createContext, useContext } from 'react'
import { GitDecorations, NO_GIT } from './git'

// What the file tree needs from App without threading props through every
// level: the root (for relative paths), git decorations, and a per-directory
// version counter that the watcher bumps when a listing changes.
export interface WorkspaceContextValue {
  root: string | null
  git: GitDecorations
  dirVersions: ReadonlyMap<string, number>
}

export const WorkspaceContext = createContext<WorkspaceContextValue>({
  root: null,
  git: NO_GIT,
  dirVersions: new Map()
})

export function useWorkspace(): WorkspaceContextValue {
  return useContext(WorkspaceContext)
}

/** Root-relative path with forward slashes, as git and the index report them. */
export function toRelative(root: string | null, path: string): string {
  if (!root || !path.startsWith(root)) return path
  return path
    .slice(root.length)
    .replace(/^[\\/]/, '')
    .split('\\')
    .join('/')
}
