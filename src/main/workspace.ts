import { watch, type FSWatcher } from 'chokidar'
import ignore, { type Ignore } from 'ignore'
import { execFile } from 'child_process'
import { promises as fs } from 'fs'
import path from 'path'
import { promisify } from 'util'
import type { GitEntry, GitFileStatus, GitState, WorkspaceEvent } from '../shared/types'

const execFileAsync = promisify(execFile)
const MAX_INDEX = 100_000
const DEBOUNCE_MS = 200
const NO_REPO: GitState = { repo: false, branch: null, ahead: 0, behind: 0, entries: [] }

type Emit = (event: WorkspaceEvent) => void

// Everything that keeps the renderer's picture of the open folder current:
// the flat file index behind Go to File, a chokidar watcher that reports which
// directories changed, and git status. All of it is per open root and torn
// down when a different folder opens.
export class Workspace {
  private root: string | null = null
  private watcher: FSWatcher | null = null
  private isRepo = false
  private pendingDirs = new Set<string>()
  private pendingFiles = new Set<string>()
  private pendingIndex = false
  private flushTimer: NodeJS.Timeout | null = null
  private gitRunning = false
  private gitQueued = false
  private files: string[] = []

  constructor(private readonly emit: Emit) {}

  async open(root: string): Promise<void> {
    await this.close()
    this.root = root
    this.isRepo = await isGitRepo(root)
    const matcher = await loadIgnore(root)

    this.watcher = watch(root, {
      ignoreInitial: true,
      ignored: (candidate, stats) =>
        this.shouldIgnore(matcher, candidate, stats?.isDirectory() ?? false)
    })
    this.watcher.on('all', (event, changed) => this.onFsEvent(event, changed))
    this.watcher.on('error', (error) => console.error('watcher', error))

    await this.publishIndex()
    await this.refreshGit()
  }

  async close(): Promise<void> {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    this.pendingDirs.clear()
    this.pendingFiles.clear()
    this.pendingIndex = false
    const watcher = this.watcher
    this.watcher = null
    this.root = null
    await watcher?.close()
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

  private shouldIgnore(matcher: Ignore, candidate: string, isDirectory: boolean): boolean {
    if (!this.root) return true
    const rel = path.relative(this.root, candidate).split(path.sep).join('/')
    if (rel === '' || rel.startsWith('..')) return false
    const [head] = rel.split('/')
    if (head === 'node_modules') return true
    if (head === '.git') {
      // Only the bits of .git that mean "the branch or index moved".
      return !(
        rel === '.git' ||
        rel === '.git/HEAD' ||
        rel === '.git/index' ||
        rel.startsWith('.git/refs')
      )
    }
    return matcher.ignores(rel) || (isDirectory && matcher.ignores(rel + '/'))
  }

  private onFsEvent(event: string, changed: string): void {
    if (!this.root) return
    const rel = path.relative(this.root, changed)
    if (!rel.startsWith('.git')) {
      if (event !== 'change') {
        this.pendingDirs.add(path.dirname(changed))
        this.pendingIndex = true
      }
      if (event === 'change' || event === 'unlink') this.pendingFiles.add(changed)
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
    this.pendingDirs.clear()
    this.pendingFiles.clear()
    this.pendingIndex = false
    if (dirs.length) this.emit({ type: 'changed', root, dirs })
    if (files.length) this.emit({ type: 'files-changed', root, paths: files })
    if (reindex) await this.publishIndex()
    await this.refreshGit()
  }

  private async publishIndex(): Promise<void> {
    const root = this.root
    if (!root) return
    const files = this.isRepo
      ? await gitListFiles(root)
      : await walkFiles(root, await loadIgnore(root))
    if (this.root === root) {
      this.files = files
      this.emit({ type: 'index', root, files })
    }
  }
}

async function loadIgnore(root: string): Promise<Ignore> {
  const matcher = ignore()
  try {
    matcher.add(await fs.readFile(path.join(root, '.gitignore'), 'utf8'))
  } catch {
    // No .gitignore. Only node_modules and .git are skipped.
  }
  return matcher
}

async function isGitRepo(root: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--show-toplevel'], { cwd: root })
    // git resolves symlinks (macOS reports /var as /private/var), so compare real paths.
    const [top, real] = await Promise.all([fs.realpath(stdout.trim()), fs.realpath(root)])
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

async function walkFiles(root: string, matcher: Ignore): Promise<string[]> {
  const files: string[] = []
  const queue = ['']
  while (queue.length && files.length < MAX_INDEX) {
    const rel = queue.shift()!
    let dirents: import('fs').Dirent[]
    try {
      dirents = await fs.readdir(path.join(root, rel), { withFileTypes: true })
    } catch {
      continue
    }
    for (const dirent of dirents) {
      const childRel = rel ? `${rel}/${dirent.name}` : dirent.name
      if (dirent.name === '.git' || dirent.name === 'node_modules') continue
      if (dirent.isDirectory()) {
        if (!matcher.ignores(childRel + '/') && !matcher.ignores(childRel)) queue.push(childRel)
      } else if (dirent.isFile() && !matcher.ignores(childRel)) {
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

// `git status --porcelain=v2 --branch -z --ignored` in one call gives the
// branch, ahead/behind, every changed path, untracked paths, and ignored
// paths (whole directories collapsed to `dir/`).
async function gitStatus(root: string): Promise<GitState> {
  let stdout: string
  try {
    ;({ stdout } = await execFileAsync(
      'git',
      ['status', '--porcelain=v2', '--branch', '-z', '--ignored', '--untracked-files=normal'],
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
  if (state.branch === '(initial)') state.branch = state.branch ?? null
  return state
}

export type { GitEntry }
