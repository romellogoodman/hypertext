import { createContext, useContext } from 'react'

// What the file tree needs from App without threading props through every
// level: the root (for relative paths) and the inline-edit state. Git status
// and directory versions change often and live in lib/workspaceStore.ts.
/** An inline input showing in the tree: a new entry under `parent`, or a rename. */
export type TreeEdit =
  { kind: 'new-file' | 'new-folder'; parent: string } | { kind: 'rename'; path: string }

export interface WorkspaceContextValue {
  root: string | null
  edit: TreeEdit | null
  editError: string | null
  onEditSubmit: (name: string) => void
  onEditCancel: () => void
  /** File whose folders should be open: the active file, when it is in the tree. */
  revealPath: string | null
  /** Set by Reveal in Sidebar: the row for `path` takes focus once per tick. */
  revealFocus: { tick: number; path: string } | null
}

export const WorkspaceContext = createContext<WorkspaceContextValue>({
  root: null,
  edit: null,
  editError: null,
  onEditSubmit: () => {},
  onEditCancel: () => {},
  revealPath: null,
  revealFocus: null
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
