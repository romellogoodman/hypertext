import fs, { promises as fsp, type FSWatcher } from 'fs'
import ignore, { type Ignore } from 'ignore'
import { execFile } from 'child_process'
import path from 'path'
import { promisify } from 'util'
import type { GitEntry, GitFileStatus, GitState, WorkspaceEvent } from '../shared/types'
import { log } from './log'

const execFileAsync = promisify(execFile)
const MAX_INDEX = 100_000
const DEBOUNCE_MS = 200
const NO_REPO: GitState = { repo: false, branch: null, ahead: 0, behind: 0, entries: [] }
/** Directory names never indexed, watched, or searched, at any depth. */
const SKIPPED_DIRS = new Set(['node_modules', '.git'])

type Emit = (event: WorkspaceEvent) => void

/**
 * `.gitignore` files at every depth, loaded on demand and cached. A path is
 * ignored if any ancestor's `.gitignore` matches it relative to that
 * ancestor. Negations across files are not modelled; git itself decides for
 * repos (the index comes from `git ls-files`), this only serves the watcher
 * and the walk of non-git folders.
 */
class IgnoreTree {
  private matchers = new Map<string, Ignore | null>()

  constructor(private readonly root: string) {}

  /** Forget a directory's `.gitignore` (call when it changes). */
  invalidate(dirRel: string): void {
    this.matchers.delete(dirRel)
  }

  private matcherFor(dirRel: string): Ignore | null {
    if (this.matchers.has(dirRel)) return this.matchers.get(dirRel) ?? null
    let matcher: Ignore | null = null
    try {
      const text = fs.readFileSync(path.join(this.root, dirRel, '.gitignore'), 'utf8')
      matcher = ignore().add(text)
    } catch {
      matcher = null
    }
    this.matchers.set(dirRel, matcher)
    return matcher
  }

  /** `rel` is root-relative with forward slashes. */
  ignores(rel: string, isDirectory: boolean): boolean {
    if (!rel) return false
    const segments = rel.split('/')
    if (segments.some((segment) => SKIPPED_DIRS.has(segment))) return true
    // Walk from the root down: each ancestor's .gitignore sees the path relative to it.
    let base = ''
    for (let i = 0; i <= segments.length - 1; i++) {
      const matcher = this.matcherFor(base)
      if (matcher) {
        const relative = base ? rel.slice(base.length + 1) : rel
        if (matcher.ignores(relative) || (isDirectory && matcher.ignores(relative + '/')))
          return true
      }
      if (i < segments.length - 1) base = base ? `${base}/${segments[i]}` : segments[i]
    }
    return false
  }
}

// Everything that keeps the renderer's picture of the open folder current:
// the flat file index behind Go to File, a recursive fs.watch that reports
// which directories and files changed, and git status. All of it is per open
// root and torn down when a different folder opens.
export class Workspace {
  private root: string | null = null
  private watcher: FSWatcher | null = null
  private ignoreTree: IgnoreTree | null = null
  private isRepo = false
  private pendingDirs = new Set<string>()
  private pendingFiles = new Set<string>()
  private pendingIndex = false
  private pendingGit = false
  private flushTimer: NodeJS.Timeout | null = null
  private gitRunning = false
  private gitQueued = false
  private files: string[] = []

  constructor(private readonly emit: Emit) {}

  async open(root: string): Promise<void> {
    await this.close()
    this.root = root
    this.ignoreTree = new IgnoreTree(root)
    this.isRepo = await isGitRepo(root)
    this.startWatcher(root)
    await Promise.all([this.publishIndex(), this.refreshGit()])
  }

  async close(): Promise<void> {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    this.pendingDirs.clear()
    this.pendingFiles.clear()
    this.pendingIndex = false
    this.pendingGit = false
    this.watcher?.close()
    this.watcher = null
    this.ignoreTree = null
    this.root = null
    this.files = []
  }

  get currentRoot(): string | null {
    return this.root
  }

  /** The latest file index, relative paths. */
  get currentFiles(): readonly string[] {
    return this.files
  }

  /** Re-run git status now (used when the window regains focus). */
  async refreshGit(): Promise<void> {
    const root = this.root
    if (!root) return
    if (this.gitRunning) {
      this.gitQueued = true
      return
    }
    this.gitRunning = true
    try {
      const state = this.isRepo ? await gitStatus(root) : NO_REPO
      if (this.root === root) this.emit({ type: 'git', root, state })
    } finally {
      this.gitRunning = false
      if (this.gitQueued) {
        this.gitQueued = false
        void this.refreshGit()
      }
    }
  }

  // One recursive watcher for the whole root (FSEvents on macOS, one
  // ReadDirectoryChangesW handle on Windows, inotify per directory on Linux).
  // Nothing here opens a descriptor per directory, which is what took the old
  // watcher past the 256-descriptor limit a Dock-launched app inherits.
  private startWatcher(root: string): void {
    let watcher: FSWatcher
    try {
      watcher = fs.watch(root, { recursive: true, persistent: true }, (event, filename) => {
        if (filename) this.onFsEvent(event, filename.toString())
      })
    } catch (error) {
      log('watcher unavailable', error)
      return
    }
    let errors = 0
    watcher.on('error', (error) => {
      if (errors++ === 0) log('watcher error (further errors suppressed)', error)
    })
    this.watcher = watcher
  }

  private onFsEvent(event: string, filename: string): void {
    const root = this.root
    const tree = this.ignoreTree
    if (!root || !tree) return
    const rel = filename.split(path.sep).join('/')
    const segments = rel.split('/')
    if (segments[0] === '.git') {
      // Only the bits of .git that mean "the branch or index moved".
      if (rel === '.git/HEAD' || rel === '.git/index' || rel.startsWith('.git/refs/'))
        this.pendingGit = true
      else return
    } else {
      if (path.basename(rel) === '.gitignore')
        tree.invalidate(path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel))
      let isDirectory = false
      let exists = true
      try {
        isDirectory = fs.statSync(path.join(root, rel)).isDirectory()
      } catch {
        exists = false
      }
      if (tree.ignores(rel, isDirectory)) return
      // `rename` covers create, delete, and rename: the parent's listing
      // changed. `change` (and a rename that lands on an existing file, which
      // is how atomic saves look) means contents may have changed.
      if (event === 'rename') {
        this.pendingDirs.add(path.join(root, path.dirname(rel)))
        this.pendingIndex = true
      }
      if (!isDirectory) this.pendingFiles.add(path.join(root, rel))
      if (!exists) this.pendingIndex = true
      this.pendingGit = true
    }
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = setTimeout(() => void this.flush(), DEBOUNCE_MS)
  }

  private async flush(): Promise<void> {
    const root = this.root
    if (!root) return
    this.flushTimer = null
    const dirs = [...this.pendingDirs]
    const files = [...this.pendingFiles]
    const reindex = this.pendingIndex
    const git = this.pendingGit
    this.pendingDirs.clear()
    this.pendingFiles.clear()
    this.pendingIndex = false
    this.pendingGit = false
    if (dirs.length) this.emit({ type: 'changed', root, dirs })
    if (files.length) this.emit({ type: 'files-changed', root, paths: files })
    if (reindex) await this.publishIndex()
    if (git) await this.refreshGit()
  }

  private async publishIndex(): Promise<void> {
    const root = this.root
    const tree = this.ignoreTree
    if (!root || !tree) return
    const files = this.isRepo ? await gitListFiles(root) : await walkFiles(root, tree)
    if (this.root === root) {
      this.files = files
      this.emit({ type: 'index', root, files })
    }
  }
}

async function isGitRepo(root: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--show-toplevel'], { cwd: root })
    // git resolves symlinks (macOS reports /var as /private/var), so compare real paths.
    const [top, real] = await Promise.all([fsp.realpath(stdout.trim()), fsp.realpath(root)])
    return top === real
  } catch {
    return false
  }
}

async function gitListFiles(root: string): Promise<string[]> {
  const { stdout } = await execFileAsync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 }
  )
  return stdout.split('\0').filter(Boolean).slice(0, MAX_INDEX)
}

/** Breadth-first walk for folders that are not git repos, honoring nested .gitignore files. */
async function walkFiles(root: string, tree: IgnoreTree): Promise<string[]> {
  const files: string[] = []
  const queue = ['']
  while (queue.length && files.length < MAX_INDEX) {
    const rel = queue.shift()!
    let dirents: fs.Dirent[]
    try {
      dirents = await fsp.readdir(path.join(root, rel), { withFileTypes: true })
    } catch {
      continue
    }
    for (const dirent of dirents) {
      const childRel = rel ? `${rel}/${dirent.name}` : dirent.name
      if (dirent.isDirectory()) {
        if (!tree.ignores(childRel, true)) queue.push(childRel)
      } else if (dirent.isFile() && !tree.ignores(childRel, false)) {
        files.push(childRel)
      }
    }
  }
  return files
}

function statusFromXY(xy: string): GitFileStatus {
  const [x, y] = xy
  if (x === 'A') return 'added'
  if (x === 'D' || y === 'D') return 'deleted'
  if (x === 'R' || x === 'C') return 'renamed'
  return 'modified'
}

// `git status --porcelain=v2 --branch -z --ignored=matching` in one call gives
// the branch, ahead/behind, every changed path, untracked paths, and ignored
// paths. `matching` is an order of magnitude cheaper than the traditional
// `--ignored` on big repos and lists the same paths our tree can use.
async function gitStatus(root: string): Promise<GitState> {
  let stdout: string
  try {
    ;({ stdout } = await execFileAsync(
      'git',
      [
        '--no-optional-locks',
        'status',
        '--porcelain=v2',
        '--branch',
        '-z',
        '--ignored=matching',
        '--untracked-files=normal'
      ],
      { cwd: root, maxBuffer: 64 * 1024 * 1024 }
    ))
  } catch {
    return NO_REPO
  }

  const state: GitState = { repo: true, branch: null, ahead: 0, behind: 0, entries: [] }
  let oid = ''
  const fields = stdout.split('\0')
  for (let i = 0; i < fields.length; i++) {
    const record = fields[i]
    if (!record) continue
    if (record.startsWith('# branch.head ')) {
      state.branch = record.slice('# branch.head '.length)
    } else if (record.startsWith('# branch.oid ')) {
      oid = record.slice('# branch.oid '.length)
    } else if (record.startsWith('# branch.ab ')) {
      const match = /\+(\d+) -(\d+)/.exec(record)
      if (match) {
        state.ahead = Number(match[1])
        state.behind = Number(match[2])
      }
    } else if (record.startsWith('# ')) {
      // Other headers (upstream) are not needed.
    } else if (record.startsWith('1 ')) {
      const parts = record.split(' ')
      state.entries.push({ path: parts.slice(8).join(' '), status: statusFromXY(parts[1]) })
    } else if (record.startsWith('2 ')) {
      const parts = record.split(' ')
      state.entries.push({ path: parts.slice(9).join(' '), status: statusFromXY(parts[1]) })
      i++ // the original path follows as its own NUL-terminated field
    } else if (record.startsWith('u ')) {
      const parts = record.split(' ')
      state.entries.push({ path: parts.slice(10).join(' '), status: 'conflict' })
    } else if (record.startsWith('? ')) {
      state.entries.push({ path: record.slice(2), status: 'untracked' })
    } else if (record.startsWith('! ')) {
      state.entries.push({ path: record.slice(2), status: 'ignored' })
    }
  }
  if (state.branch === '(detached)') state.branch = oid ? oid.slice(0, 7) : 'detached'
  return state
}

export type { GitEntry }
