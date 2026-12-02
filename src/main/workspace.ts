import fs, { promises as fsp, type FSWatcher } from 'fs'
import ignore, { type Ignore } from 'ignore'
import { execFile } from 'child_process'
import path from 'path'
import { promisify } from 'util'
import type { GitState, WorkspaceEvent } from '../shared/types'
import { NO_REPO, fetch as gitFetch, repoInfo, stamp, status, type RepoInfo } from './git'
import { log } from './log'

const execFileAsync = promisify(execFile)
const MAX_INDEX = 100_000
/** Tree and open-buffer updates: what the user sees change. */
const TREE_DEBOUNCE_MS = 200
/** The full index rebuild coalesces bursts (installs, builds) more aggressively. */
const INDEX_DEBOUNCE_MS = 1000
/** git status is the most expensive step; give it its own trailing window. */
const GIT_DEBOUNCE_MS = 750
/** A focus-triggered refresh is skipped this soon after the last one. */
const GIT_FOCUS_MIN_GAP_MS = 2000
/** Background fetch, so ahead/behind stays honest while the app is open. */
const FETCH_INTERVAL_MS = 10 * 60_000
/** A focus-triggered fetch is skipped this soon after the last one. */
const FETCH_FOCUS_MIN_GAP_MS = 5 * 60_000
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
      // No .gitignore here.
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
  private repo: RepoInfo | null = null
  private pendingDirs = new Set<string>()
  private pendingFiles = new Set<string>()
  private treeTimer: NodeJS.Timeout | null = null
  private indexTimer: NodeJS.Timeout | null = null
  private gitTimer: NodeJS.Timeout | null = null
  private fetchTimer: NodeJS.Timeout | null = null
  private gitRunning = false
  private gitQueued = false
  private lastGitAt = 0
  private lastGitStamp = ''
  private lastFetchAt = 0
  private fetchFailed = false
  private gitState: GitState = NO_REPO
  private files: string[] = []

  constructor(private readonly emit: Emit) {}

  async open(root: string): Promise<void> {
    await this.close()
    this.root = root
    this.ignoreTree = new IgnoreTree(root)
    this.repo = await repoInfo(root)
    this.startWatcher(root)
    await Promise.all([this.publishIndex(), this.refreshGit()])
    if (this.repo) {
      this.fetchTimer = setInterval(() => void this.fetchInBackground(), FETCH_INTERVAL_MS)
      void this.fetchInBackground()
    }
  }

  async close(): Promise<void> {
    for (const timer of [this.treeTimer, this.indexTimer, this.gitTimer])
      if (timer) clearTimeout(timer)
    if (this.fetchTimer) clearInterval(this.fetchTimer)
    this.treeTimer = this.indexTimer = this.gitTimer = this.fetchTimer = null
    this.pendingDirs.clear()
    this.pendingFiles.clear()
    this.lastGitAt = 0
    this.lastGitStamp = ''
    this.lastFetchAt = 0
    this.fetchFailed = false
    this.gitState = NO_REPO
    this.watcher?.close()
    this.watcher = null
    this.ignoreTree = null
    this.repo = null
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

  /** The last git status sent to the renderer. */
  get currentGit(): GitState {
    return this.gitState
  }

  /** The repository's git directory, or null when the folder is not a repo's top level. */
  get gitDir(): string | null {
    return this.repo?.gitDir ?? null
  }

  /**
   * Git status on window focus, skipped when it ran a moment ago or nothing
   * in .git moved since (index, HEAD, packed-refs mtimes). Git commands in a
   * terminal change those files, so this still catches up on every real change.
   * A fetch follows when the last one is old enough.
   */
  refreshGitOnFocus(): void {
    const repo = this.repo
    if (!this.root || !repo) return
    if (Date.now() - this.lastFetchAt > FETCH_FOCUS_MIN_GAP_MS) void this.fetchInBackground()
    if (Date.now() - this.lastGitAt < GIT_FOCUS_MIN_GAP_MS) return
    if (stamp(repo.gitDir) === this.lastGitStamp) return
    void this.refreshGit()
  }

  /** Re-run git status now. */
  async refreshGit(): Promise<void> {
    const root = this.root
    if (!root) return
    if (this.gitRunning) {
      this.gitQueued = true
      return
    }
    this.gitRunning = true
    try {
      const repo = this.repo
      const current = repo ? stamp(repo.gitDir) : ''
      let state = NO_REPO
      if (repo) {
        try {
          state = await status(root, repo.gitDir)
        } catch (error) {
          log('git status', error)
        }
      }
      if (this.root === root) {
        this.lastGitAt = Date.now()
        this.lastGitStamp = current
        this.gitState = state
        this.emit({ type: 'git', root, state })
      }
    } finally {
      this.gitRunning = false
      if (this.gitQueued) {
        this.gitQueued = false
        void this.refreshGit()
      }
    }
  }

  /**
   * `git fetch` without anyone asking, so the sync button and the arrows in
   * the status bar reflect the remote. Never prompts (GIT_TERMINAL_PROMPT is
   * off); a failure is logged once and tried again next time.
   */
  private async fetchInBackground(): Promise<void> {
    const root = this.root
    if (!root || !this.repo || !this.gitState.hasRemote) return
    this.lastFetchAt = Date.now()
    try {
      await gitFetch(root)
      this.fetchFailed = false
    } catch (error) {
      if (!this.fetchFailed) log('background fetch', error)
      this.fetchFailed = true
    }
    // FETCH_HEAD and refs/remotes changed; the watcher usually notices, but
    // a repo whose .git lives elsewhere (a worktree) would not.
    if (this.root === root) this.scheduleGit()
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
      // Only the bits of .git that mean "the branch, the index, or a merge moved".
      if (
        rel === '.git/HEAD' ||
        rel === '.git/index' ||
        rel === '.git/packed-refs' ||
        rel === '.git/FETCH_HEAD' ||
        rel === '.git/MERGE_HEAD' ||
        rel.startsWith('.git/refs/')
      ) {
        this.scheduleGit()
      }
      return
    }
    if (path.basename(rel) === '.gitignore') {
      const dir = path.posix.dirname(rel)
      tree.invalidate(dir === '.' ? '' : dir)
    }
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
    if (event === 'rename' || !exists) {
      this.pendingDirs.add(path.join(root, path.dirname(rel)))
      this.scheduleIndex()
    }
    if (!isDirectory) this.pendingFiles.add(path.join(root, rel))
    if (this.treeTimer) clearTimeout(this.treeTimer)
    this.treeTimer = setTimeout(() => this.flushTree(), TREE_DEBOUNCE_MS)
    this.scheduleGit()
  }

  private flushTree(): void {
    const root = this.root
    if (!root) return
    this.treeTimer = null
    const dirs = [...this.pendingDirs]
    const files = [...this.pendingFiles]
    this.pendingDirs.clear()
    this.pendingFiles.clear()
    if (dirs.length) this.emit({ type: 'changed', root, dirs })
    if (files.length) this.emit({ type: 'files-changed', root, paths: files })
  }

  private scheduleIndex(): void {
    if (this.indexTimer) clearTimeout(this.indexTimer)
    this.indexTimer = setTimeout(() => {
      this.indexTimer = null
      void this.publishIndex()
    }, INDEX_DEBOUNCE_MS)
  }

  private scheduleGit(): void {
    if (!this.repo) return
    if (this.gitTimer) clearTimeout(this.gitTimer)
    this.gitTimer = setTimeout(() => {
      this.gitTimer = null
      void this.refreshGit()
    }, GIT_DEBOUNCE_MS)
  }

  private async publishIndex(): Promise<void> {
    const root = this.root
    const tree = this.ignoreTree
    if (!root || !tree) return
    const files = this.repo ? await gitListFiles(root) : await walkFiles(root, tree)
    if (this.root === root) {
      this.files = files
      this.emit({ type: 'index', root, files })
    }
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
