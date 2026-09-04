import type { GitChange, GitFileStatus, GitState } from '@shared/types'

// Lookups over one git status snapshot. Paths are relative to the root with
// forward slashes, matching what main sends.

const PRIORITY: Record<GitFileStatus, number> = {
  conflict: 6,
  deleted: 5,
  untracked: 4,
  added: 3,
  renamed: 2,
  modified: 1,
  ignored: 0
}

/** What a folder row shows: its own status, or a dot for changes inside it. */
export type DirGitStatus = GitFileStatus | `contains:${GitFileStatus}`

export const GIT_TITLE: Record<GitFileStatus, string> = {
  modified: 'Modified',
  added: 'Added',
  untracked: 'Untracked',
  deleted: 'Deleted',
  renamed: 'Renamed',
  conflict: 'Merge conflict',
  ignored: 'Ignored'
}

export const GIT_LETTER: Record<GitFileStatus, string> = {
  modified: 'M',
  added: 'A',
  untracked: 'U',
  deleted: 'D',
  renamed: 'R',
  conflict: 'C',
  ignored: ''
}

export class GitDecorations {
  readonly repo: boolean
  readonly branch: string | null
  readonly head: string | null
  readonly detached: boolean
  readonly unborn: boolean
  readonly upstream: string | null
  readonly ahead: number
  readonly behind: number
  readonly hasRemote: boolean
  readonly merging: boolean
  readonly lastFetchedAt: number | null
  /** The Changes list, one row per file, conflicts first. */
  readonly changes: readonly GitChange[]
  private files = new Map<string, GitFileStatus>()
  /** Whole directories reported by git, e.g. an untracked or ignored folder. */
  private dirs = new Map<string, GitFileStatus>()
  /** Ancestors of changed paths, carrying the most significant child status. */
  private parents = new Map<string, GitFileStatus>()
  private changeByPath = new Map<string, GitChange>()

  constructor(state: GitState) {
    this.repo = state.repo
    this.branch = state.branch
    this.head = state.head
    this.detached = state.detached
    this.unborn = state.unborn
    this.upstream = state.upstream
    this.ahead = state.ahead
    this.behind = state.behind
    this.hasRemote = state.hasRemote
    this.merging = state.merging
    this.lastFetchedAt = state.lastFetchedAt
    this.changes = state.changes
    for (const change of state.changes) this.changeByPath.set(change.path, change)
    for (const entry of state.entries) {
      if (entry.path.endsWith('/')) {
        const dir = entry.path.slice(0, -1)
        this.dirs.set(dir, entry.status)
        if (entry.status !== 'ignored') this.markParents(dir, entry.status)
      } else {
        this.files.set(entry.path, entry.status)
        if (entry.status !== 'ignored') this.markParents(entry.path, entry.status)
      }
    }
  }

  private markParents(rel: string, status: GitFileStatus): void {
    let cut = rel.lastIndexOf('/')
    while (cut > 0) {
      const dir = rel.slice(0, cut)
      const current = this.parents.get(dir)
      if (!current || PRIORITY[status] > PRIORITY[current]) this.parents.set(dir, status)
      cut = dir.lastIndexOf('/')
    }
  }

  private inherited(rel: string): GitFileStatus | undefined {
    let cut = rel.lastIndexOf('/')
    while (cut > 0) {
      const dir = rel.slice(0, cut)
      const status = this.dirs.get(dir)
      if (status) return status
      cut = dir.lastIndexOf('/')
    }
    return undefined
  }

  fileStatus(rel: string): GitFileStatus | null {
    return this.files.get(rel) ?? this.inherited(rel) ?? null
  }

  /** A folder's own status (git reported the whole folder, or an ancestor is
   *  untracked/ignored) or `contains:<status>` for the most significant change
   *  somewhere beneath it. */
  dirStatus(rel: string): DirGitStatus | null {
    const own = this.dirs.get(rel) ?? this.inherited(rel)
    if (own) return own
    const inside = this.parents.get(rel)
    return inside ? `contains:${inside}` : null
  }

  /** The Changes row for a file, if it has one. */
  change(rel: string): GitChange | null {
    return this.changeByPath.get(rel) ?? null
  }
}

export const NO_GIT = new GitDecorations({
  repo: false,
  branch: null,
  head: null,
  detached: false,
  unborn: false,
  upstream: null,
  ahead: 0,
  behind: 0,
  hasRemote: false,
  merging: false,
  lastFetchedAt: null,
  entries: [],
  changes: []
})

/** What the sync button does next, from the branch's relation to its upstream. */
export type SyncAction = 'publish' | 'pull' | 'push' | 'fetch' | 'none'

export function syncActionFor(git: GitDecorations): SyncAction {
  if (!git.repo || !git.hasRemote || git.detached || git.unborn)
    return git.hasRemote ? 'fetch' : 'none'
  if (!git.upstream) return 'publish'
  if (git.behind > 0) return 'pull'
  if (git.ahead > 0) return 'push'
  return 'fetch'
}
