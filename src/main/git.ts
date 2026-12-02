import { execFile } from 'child_process'
import fs, { promises as fsp } from 'fs'
import os from 'os'
import path from 'path'
import type {
  GitBranch,
  GitChange,
  GitCommit,
  GitCommitDetail,
  GitCommitFile,
  GitDiff,
  GitEntry,
  GitFileStatus,
  GitLogPage,
  GitRemoteInfo,
  GitState
} from '../shared/types'
import { viewerKind } from '../shared/viewers'

// Every git command the app runs, in main, against the open folder. The
// renderer never sees a git binary; it asks for status, diffs, commits, and
// the handful of operations below through IPC. Shape and several rules come
// from GitHub Desktop's `app/src/lib/git` (MIT; see
// agent_docs/borrowed-github-desktop.md): exit codes that are not errors,
// NUL-separated output split as bytes, stdin for path lists, and the
// three-step staging that makes "commit the checked files" safe.

/** Git can print a lot; a huge diff is refused by the size gates below, not by the runner. */
const MAX_OUTPUT = 64 * 1024 * 1024
/** How much of a failed command's output is kept for the error message. */
const ERROR_TAIL = 256 * 1024
/** Above this, a diff side is not sent to the renderer. */
const MAX_DIFF_SIDE = 4 * 1024 * 1024
/** Above this, a commit's patch is not loaded and only its file list shows. */
const MAX_PATCH = 4 * 1024 * 1024
/** git's well-known empty tree, for diffing the first commit. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const MAX_UNPUSHED = 2000

export class GitError extends Error {
  constructor(
    message: string,
    readonly stderr = '',
    readonly code: number | null = null
  ) {
    super(message)
    this.name = 'GitError'
  }
}

interface RunOptions {
  /** Exit codes to treat as success besides 0. */
  okCodes?: number[]
  stdin?: string
  maxBuffer?: number
}

interface RunResult {
  stdout: Buffer
  stderr: string
  code: number
}

let cachedEnv: NodeJS.ProcessEnv | null = null

// A Dock-launched app inherits a minimal PATH. Credential helpers such as
// `gh auth git-credential` live in Homebrew's bin, so those directories are
// added when they exist. Terminal prompts are off: a missing credential
// becomes an error instead of a hung process.
function gitEnv(): NodeJS.ProcessEnv {
  if (cachedEnv) return cachedEnv
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin')]
  const current = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  for (const dir of extra) {
    if (!current.includes(dir) && fs.existsSync(dir)) current.push(dir)
  }
  cachedEnv = {
    ...process.env,
    PATH: current.join(path.delimiter),
    GIT_TERMINAL_PROMPT: '0',
    TERM: 'dumb',
    LC_ALL: 'C'
  }
  return cachedEnv
}

function run(root: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      args,
      {
        cwd: root,
        env: gitEnv(),
        encoding: 'buffer',
        maxBuffer: options.maxBuffer ?? MAX_OUTPUT
      },
      (error, stdout, stderr) => {
        const out = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout)
        const err = Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr)
        if (!error) {
          resolve({ stdout: out, stderr: err, code: 0 })
          return
        }
        const failure = error as NodeJS.ErrnoException & { code?: number | string }
        if (typeof failure.code === 'number') {
          if ((options.okCodes ?? []).includes(failure.code)) {
            resolve({ stdout: out, stderr: err, code: failure.code })
            return
          }
          reject(new GitError(describeFailure(args, err, out, failure.code), err, failure.code))
          return
        }
        if (failure.code === 'ENOENT') {
          reject(new GitError('git is not installed. Install the Xcode command line tools.'))
          return
        }
        if (failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          reject(new GitError('git produced more output than the app can read.'))
          return
        }
        reject(new GitError(failure.message, err, null))
      }
    )
    if (child.stdin) {
      child.stdin.on('error', () => {})
      child.stdin.end(options.stdin ?? '')
    }
  })
}

// One sentence per failure the user can act on. The regexes are the ones
// GitHub Desktop matches against git's stderr (dugite's error list); the
// wording is ours. Anything else shows git's own last lines.
const FAILURES: Array<[RegExp, string]> = [
  [
    /Authentication failed|could not read Username|could not read Password|Permission denied \(publickey|Invalid username or password|terminal prompts disabled|Support for password authentication was removed/i,
    'Authentication failed. Set up a credential helper (for GitHub: gh auth setup-git) or an SSH key, then try again.'
  ],
  [
    /Updates were rejected|\[rejected\].*(fetch first|non-fast-forward|stale info)/i,
    'The remote has commits you do not have yet. Pull first, then push.'
  ],
  [/nothing to commit|no changes added to commit/i, 'There are no changes to commit.'],
  [
    /Your local changes to the following files would be overwritten|untracked working tree files would be overwritten/i,
    'Your changes would be overwritten. Commit or discard them first.'
  ],
  [
    /Unable to create .*\.lock.*File exists|\.lock': File exists|index\.lock/i,
    'A lock file exists in the repository (.git/index.lock). Another git process may be running.'
  ],
  [
    /CONFLICT \(|Automatic merge failed|fix conflicts and then commit|unmerged files|needs merge/i,
    'There are merge conflicts. Resolve them in the editor, then commit.'
  ],
  [
    /Could not resolve host|unable to access|Connection (refused|timed out)|remote end hung up|Network is unreachable|Could not read from remote repository/i,
    'Could not reach the remote. Check your connection and try again.'
  ],
  [
    /Repository not found|does not appear to be a git repository|remote: Not Found/i,
    'The remote repository was not found. You may not have access, or it was moved.'
  ],
  [/A branch named .* already exists|already exists\./i, 'A branch with that name already exists.'],
  [/protected branch/i, 'This branch is protected. The remote refused the push.'],
  [
    /Need to specify how to reconcile divergent branches/i,
    'The branches have diverged. Set pull.rebase or pull.ff in your git config, then pull again.'
  ],
  [
    /no upstream branch|no tracking information|no upstream configured/i,
    'This branch has no upstream yet. Push to publish it.'
  ],
  [
    /No configured push destination|No remote repository specified|No such remote/i,
    'No remote is configured for this repository.'
  ],
  [
    /Please tell me who you are|Author identity unknown|empty ident name/i,
    'Git needs your name and email. Run: git config --global user.name and user.email.'
  ],
  [
    /dubious ownership/i,
    'Git refuses this folder: it is owned by another user (dubious ownership).'
  ],
  [/not a git repository/i, 'This folder is not a git repository.'],
  [/pathspec .* did not match/i, 'A file in this operation no longer exists.'],
  [/hook.*(failed|exited)|pre-commit|commit-msg/i, 'A git hook rejected the commit.']
]

function describeFailure(args: string[], stderr: string, stdout: Buffer, code: number): string {
  const text = `${stderr}\n${stdout.toString('utf8', Math.max(0, stdout.length - ERROR_TAIL))}`
  for (const [pattern, message] of FAILURES) if (pattern.test(text)) return message
  // Progress output rewrites lines with \r; keep the last state of each.
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.split('\r').pop() ?? '')
    .map((line) => line.replace(/^(fatal|error|warning|hint): /, '').trim())
    .filter((line) => line && !line.startsWith('hint:'))
  const tail = lines.slice(-2).join(' ')
  return tail || `git ${args[0] ?? ''} failed (exit code ${code})`
}

// ---------------------------------------------------------------------------
// Repository detection and status

export interface RepoInfo {
  topLevel: string
  gitDir: string
}

/** The repository `root` is the top level of, or null if it is not one. */
export async function repoInfo(root: string): Promise<RepoInfo | null> {
  try {
    const { stdout } = await run(root, ['rev-parse', '--show-toplevel', '--absolute-git-dir'])
    const [top, gitDir] = stdout.toString('utf8').trim().split('\n')
    if (!top || !gitDir) return null
    // git resolves symlinks (macOS reports /var as /private/var), so compare real paths.
    const [realTop, realRoot] = await Promise.all([fsp.realpath(top), fsp.realpath(root)])
    return realTop === realRoot ? { topLevel: top, gitDir } : null
  } catch {
    return null
  }
}

/** mtimes of the .git files that change when history, the index, or the branch does. */
export function stamp(gitDir: string): string {
  return ['index', 'HEAD', 'packed-refs', 'FETCH_HEAD', 'MERGE_HEAD']
    .map((name) => {
      try {
        return String(fs.statSync(path.join(gitDir, name)).mtimeMs)
      } catch {
        return '-'
      }
    })
    .join('|')
}

export const NO_REPO: GitState = {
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
}

/** Split NUL-separated output as bytes, then decode each piece: paths are bytes, not text. */
function splitNul(buffer: Buffer): string[] {
  const parts: string[] = []
  let start = 0
  for (let i = 0; i < buffer.length; i++) {
    if (buffer[i] === 0) {
      parts.push(buffer.toString('utf8', start, i))
      start = i + 1
    }
  }
  if (start < buffer.length) parts.push(buffer.toString('utf8', start))
  return parts
}

function changeStatus(xy: string): GitChange['status'] | null {
  const [x, y] = xy
  // Added in the index, then deleted from the working tree: the file is
  // gone and HEAD never had it. Nothing to show or commit.
  if (x === 'A' && y === 'D') return null
  if (x === 'D' || y === 'D') return 'deleted'
  if (x === 'A') return 'added'
  if (x === 'R' || x === 'C') return 'renamed'
  return 'modified'
}

function fileStatusOf(status: GitChange['status']): GitFileStatus {
  return status
}

/**
 * One `git status --porcelain=v2` call gives the branch headers, every
 * changed, untracked, and ignored path. `--ignored=matching` is an order of
 * magnitude cheaper than `--ignored` on big repos. Untracked directories
 * come back collapsed (one row for the tree) and are expanded with
 * `ls-files` for the Changes list, which wants a row per file.
 */
export async function status(root: string, gitDir: string): Promise<GitState> {
  const [result, remotes] = await Promise.all([
    run(root, [
      '--no-optional-locks',
      'status',
      '--porcelain=v2',
      '--branch',
      '-z',
      '--ignored=matching',
      '--untracked-files=normal'
    ]),
    listRemotes(root).catch((): string[] => [])
  ])
  const state: GitState = {
    ...NO_REPO,
    repo: true,
    hasRemote: remotes.length > 0,
    merging: fs.existsSync(path.join(gitDir, 'MERGE_HEAD')),
    lastFetchedAt: mtimeOf(path.join(gitDir, 'FETCH_HEAD')),
    entries: [],
    changes: []
  }
  const entries: GitEntry[] = []
  const changes: GitChange[] = []
  const untrackedDirs: string[] = []
  const fields = splitNul(result.stdout)
  for (let i = 0; i < fields.length; i++) {
    const record = fields[i]
    if (!record) continue
    if (record.startsWith('# branch.head ')) {
      const head = record.slice('# branch.head '.length)
      if (head === '(detached)') state.detached = true
      else state.branch = head
    } else if (record.startsWith('# branch.oid ')) {
      const oid = record.slice('# branch.oid '.length)
      if (oid === '(initial)') state.unborn = true
      else state.head = oid
    } else if (record.startsWith('# branch.upstream ')) {
      state.upstream = record.slice('# branch.upstream '.length)
    } else if (record.startsWith('# branch.ab ')) {
      const match = /\+(\d+) -(\d+)/.exec(record)
      if (match) {
        state.ahead = Number(match[1])
        state.behind = Number(match[2])
      }
    } else if (record.startsWith('# ')) {
      // Other headers are not needed.
    } else if (record.startsWith('1 ')) {
      const parts = record.split(' ')
      const file = parts.slice(8).join(' ')
      const kind = changeStatus(parts[1])
      if (!kind) continue
      entries.push({ path: file, status: fileStatusOf(kind) })
      changes.push({ path: file, status: kind })
    } else if (record.startsWith('2 ')) {
      const parts = record.split(' ')
      const file = parts.slice(9).join(' ')
      const oldPath = fields[++i] // the original path follows as its own field
      const kind = changeStatus(parts[1]) ?? 'renamed'
      entries.push({ path: file, status: fileStatusOf(kind) })
      changes.push({ path: file, status: kind, oldPath })
    } else if (record.startsWith('u ')) {
      const parts = record.split(' ')
      const file = parts.slice(10).join(' ')
      entries.push({ path: file, status: 'conflict' })
      changes.push({ path: file, status: 'conflict' })
    } else if (record.startsWith('? ')) {
      const file = record.slice(2)
      entries.push({ path: file, status: 'untracked' })
      if (file.endsWith('/')) untrackedDirs.push(file)
      else changes.push({ path: file, status: 'untracked' })
    } else if (record.startsWith('! ')) {
      entries.push({ path: record.slice(2), status: 'ignored' })
    }
  }
  if (state.detached && state.head) state.branch = state.head.slice(0, 7)
  if (untrackedDirs.length) {
    try {
      const listed = await run(root, [
        '--literal-pathspecs',
        'ls-files',
        '--others',
        '--exclude-standard',
        '-z',
        '--',
        ...untrackedDirs
      ])
      for (const file of splitNul(listed.stdout)) {
        if (file) changes.push({ path: file, status: 'untracked' })
      }
    } catch {
      for (const dir of untrackedDirs) changes.push({ path: dir, status: 'untracked' })
    }
  }
  // Conflicts first, then the rest in git's (path) order, which is what
  // people expect to scan.
  changes.sort((a, b) =>
    a.status === 'conflict' && b.status !== 'conflict'
      ? -1
      : b.status === 'conflict' && a.status !== 'conflict'
        ? 1
        : a.path.localeCompare(b.path)
  )
  state.entries = entries
  state.changes = changes
  return state
}

function mtimeOf(file: string): number | null {
  try {
    return Math.round(fs.statSync(file).mtimeMs)
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// History

const LOG_FIELDS = [
  '%H',
  '%h',
  '%P',
  '%an',
  '%ae',
  '%ad',
  '%D',
  '%s',
  '%b',
  '%(trailers:key=Co-authored-by,valueonly,unfold)'
]

function parseIdentityDate(raw: string): number {
  // `--date=raw` gives "<seconds> <+zone>".
  const seconds = Number.parseInt(raw, 10)
  return Number.isFinite(seconds) ? seconds * 1000 : 0
}

function parseCoAuthors(raw: string): Array<{ name: string; email: string }> {
  const authors: Array<{ name: string; email: string }> = []
  for (const line of raw.split('\n')) {
    const match = /^\s*(.*?)\s*<([^>]*)>\s*$/.exec(line)
    if (match) authors.push({ name: match[1], email: match[2] })
  }
  return authors
}

function stripTrailers(body: string): string {
  return body
    .split('\n')
    .filter((line) => !/^co-authored-by:/i.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function parseLog(stdout: Buffer): GitCommit[] {
  const fields = splitNul(stdout)
  const commits: GitCommit[] = []
  for (let i = 0; i + LOG_FIELDS.length <= fields.length; i += LOG_FIELDS.length) {
    const [sha, shortSha, parents, authorName, authorEmail, date, refs, summary, body, trailers] =
      fields.slice(i, i + LOG_FIELDS.length)
    if (!sha) continue
    commits.push({
      sha,
      shortSha,
      summary,
      body: stripTrailers(body),
      authorName,
      authorEmail,
      authorDate: parseIdentityDate(date),
      parents: parents.split(' ').filter(Boolean),
      coAuthors: parseCoAuthors(trailers),
      // Tag names may contain commas, so the separator is comma-space.
      refs: refs
        .split(', ')
        .map((ref) => ref.replace(/^HEAD -> /, '').replace(/^tag: /, ''))
        .filter(Boolean)
    })
  }
  return commits
}

async function logCommits(
  root: string,
  revision: string,
  { skip = 0, limit = 100 } = {}
): Promise<GitCommit[]> {
  // Exit 128 means an unborn branch: no commits yet.
  const { stdout, code } = await run(
    root,
    [
      'log',
      `--max-count=${limit}`,
      `--skip=${skip}`,
      '--date=raw',
      '--no-show-signature',
      '--no-color',
      '-z',
      `--format=${LOG_FIELDS.join('%x00')}`,
      revision,
      '--'
    ],
    { okCodes: [128] }
  )
  return code === 0 ? parseLog(stdout) : []
}

export async function log(root: string, skip: number, limit: number): Promise<GitLogPage> {
  const [commits, unpushed] = await Promise.all([
    logCommits(root, 'HEAD', { skip, limit: limit + 1 }),
    unpushedCommits(root)
  ])
  return {
    commits: commits.slice(0, limit),
    unpushed,
    hasMore: commits.length > limit
  }
}

/** Commits on HEAD that the upstream does not have. Empty without an upstream. */
async function unpushedCommits(root: string): Promise<string[]> {
  const { stdout, code } = await run(
    root,
    ['rev-list', `--max-count=${MAX_UNPUSHED}`, '@{upstream}..HEAD'],
    { okCodes: [128] }
  )
  if (code !== 0) return []
  return stdout.toString('utf8').split('\n').filter(Boolean)
}

function commitFileStatus(code: string): GitCommitFile['status'] {
  switch (code[0]) {
    case 'A':
      return 'added'
    case 'D':
      return 'deleted'
    case 'R':
    case 'C':
      return 'renamed'
    default:
      return 'modified'
  }
}

/**
 * Files a commit touched, with line counts, from one `git log` call with
 * `--raw --numstat -z`: the raw records come first (`:mode mode sha sha
 * STATUS\0path\0`, renames with two paths), then the numstat records
 * (`added\tdeleted\tpath\0`, renames as `added\tdeleted\t\0old\0new\0`).
 */
function parseRawNumstat(stdout: Buffer): GitCommitFile[] {
  const tokens = splitNul(stdout)
  const files = new Map<string, GitCommitFile>()
  let i = 0
  while (i < tokens.length && tokens[i].startsWith(':')) {
    const parts = tokens[i].split(' ')
    const status = parts[4] ?? 'M'
    if (status[0] === 'R' || status[0] === 'C') {
      const oldPath = tokens[i + 1]
      const file = tokens[i + 2]
      files.set(file, {
        path: file,
        oldPath,
        status: commitFileStatus(status),
        additions: null,
        deletions: null
      })
      i += 3
    } else {
      const file = tokens[i + 1]
      files.set(file, {
        path: file,
        status: commitFileStatus(status),
        additions: null,
        deletions: null
      })
      i += 2
    }
  }
  while (i < tokens.length) {
    const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(tokens[i])
    if (!match) {
      i++
      continue
    }
    const additions = match[1] === '-' ? null : Number(match[1])
    const deletions = match[2] === '-' ? null : Number(match[2])
    let file = match[3]
    if (file === '') {
      // A rename: the two paths follow as their own fields.
      file = tokens[i + 2]
      i += 3
    } else {
      // The path is inside the record; nothing else to skip.
      i += 1
    }
    const entry = files.get(file)
    if (entry) {
      entry.additions = additions
      entry.deletions = deletions
    } else {
      files.set(file, { path: file, status: 'modified', additions, deletions })
    }
  }
  return [...files.values()]
}

export async function commitDetail(root: string, sha: string): Promise<GitCommitDetail> {
  const [commits, raw, patch] = await Promise.all([
    logCommits(root, sha, { limit: 1 }),
    run(root, [
      'log',
      '-1',
      '-m',
      '--first-parent',
      '-C',
      '-M',
      '--raw',
      '--numstat',
      '--format=',
      '-z',
      sha,
      '--'
    ]),
    run(root, [
      'log',
      '-1',
      '-m',
      '--first-parent',
      '-M',
      '--no-color',
      '--no-ext-diff',
      '--format=',
      '--patch',
      sha,
      '--'
    ])
  ])
  const commit = commits[0]
  if (!commit) throw new GitError(`No commit ${sha.slice(0, 7)} in this repository.`)
  return {
    commit,
    files: parseRawNumstat(raw.stdout),
    patch: patch.stdout.length > MAX_PATCH ? null : patch.stdout.toString('utf8')
  }
}

// ---------------------------------------------------------------------------
// File contents at a revision, and diffs

/** Bytes of `rev:path`, or null when the file is not there. */
export async function showBlob(root: string, rev: string, file: string): Promise<Buffer | null> {
  const { stdout, code } = await run(root, ['show', `${rev}:${file}`], { okCodes: [128] })
  return code === 0 ? stdout : null
}

function looksBinary(buffer: Buffer): boolean {
  const limit = Math.min(buffer.length, 8000)
  for (let i = 0; i < limit; i++) if (buffer[i] === 0) return true
  return false
}

function diffOf(
  name: string,
  oldName: string | undefined,
  old: Buffer | null,
  current: Buffer | null
): GitDiff {
  const base: GitDiff = { kind: 'text', name, oldName, old: null, new: null }
  if (viewerKind(name) === 'image' || (oldName && viewerKind(oldName) === 'image')) {
    // The renderer loads both images through the file scheme; here it only
    // needs to know which sides exist.
    return { ...base, kind: 'image', old: old ? '' : null, new: current ? '' : null }
  }
  if ((old && old.length > MAX_DIFF_SIDE) || (current && current.length > MAX_DIFF_SIDE)) {
    return { ...base, kind: 'too-large' }
  }
  if ((old && looksBinary(old)) || (current && looksBinary(current))) {
    return { ...base, kind: 'binary' }
  }
  return {
    ...base,
    old: old ? old.toString('utf8') : null,
    new: current ? current.toString('utf8') : null
  }
}

/** HEAD's version and the working copy of a file. `oldPath` is where a renamed file was. */
export async function workingDiff(root: string, file: string, oldPath?: string): Promise<GitDiff> {
  const [old, current] = await Promise.all([
    showBlob(root, 'HEAD', oldPath ?? file),
    fsp.readFile(path.join(root, file)).catch(() => null)
  ])
  return diffOf(file, oldPath, old, current)
}

/** Both sides of a file in a commit, against the first parent. */
export async function commitFileDiff(
  root: string,
  sha: string,
  file: string,
  oldPath?: string
): Promise<GitDiff> {
  const [old, current] = await Promise.all([
    showBlob(root, `${sha}^`, oldPath ?? file),
    showBlob(root, sha, file)
  ])
  return diffOf(file, oldPath, old, current)
}

// ---------------------------------------------------------------------------
// Committing, undoing, discarding

function nulList(paths: string[]): string {
  return paths.join('\0')
}

/**
 * Commit exactly `paths`. The index is treated as hidden state: everything is
 * unstaged, the listed paths (which include the old side of a rename) are
 * staged, and the commit is made from that. Anything staged by hand in a
 * terminal is folded into the working changes, which is what the Changes
 * list showed.
 */
export async function commit(root: string, message: string, paths: string[]): Promise<string> {
  if (!message.trim()) throw new GitError('A commit summary is required.')
  if (paths.length === 0) throw new GitError('Select one or more files to commit.')
  await run(root, ['reset', '-q', '--', '.'], { okCodes: [1] })
  await run(
    root,
    ['--literal-pathspecs', 'add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'],
    {
      stdin: nulList(paths)
    }
  )
  await run(root, ['commit', '-q', '-F', '-'], { stdin: message })
  const { stdout } = await run(root, ['rev-parse', 'HEAD'])
  return stdout.toString('utf8').trim()
}

/** Move HEAD back one commit, keeping its changes in the working tree. Resolves to the undone message. */
export async function undoCommit(root: string): Promise<string> {
  const { stdout } = await run(root, ['log', '-1', '--format=%P%x00%B', 'HEAD'])
  const [parents, message] = splitNul(stdout)
  if (!parents?.trim()) {
    // The first commit: delete the ref and the branch is unborn again.
    await run(root, ['update-ref', '-d', 'HEAD'])
  } else {
    await run(root, ['reset', '-q', '--mixed', 'HEAD~1'])
  }
  return (message ?? '').trim()
}

export async function resetToCommit(root: string, sha: string): Promise<void> {
  await run(root, ['reset', '-q', '--mixed', sha, '--'])
}

/**
 * Throw away changes. Tracked files go back to HEAD's version; files HEAD
 * does not have are moved to the Trash through `trash`. Conflicted files
 * take HEAD's side.
 */
export async function discard(
  root: string,
  changes: GitChange[],
  trash: (file: string) => Promise<void>
): Promise<void> {
  const conflicts = changes.filter((change) => change.status === 'conflict').map((c) => c.path)
  const others = changes.filter((change) => change.status !== 'conflict')
  const paths = [...new Set(others.flatMap((c) => (c.oldPath ? [c.path, c.oldPath] : [c.path])))]
  if (paths.length) {
    // Unstage: the index now matches HEAD for these paths.
    await run(
      root,
      ['--literal-pathspecs', 'reset', '-q', '--pathspec-from-file=-', '--pathspec-file-nul'],
      {
        stdin: nulList(paths),
        okCodes: [1]
      }
    )
    const listed = await run(root, ['ls-files', '-z'])
    const tracked = new Set(splitNul(listed.stdout))
    const restore = paths.filter((p) => tracked.has(p))
    const remove = paths.filter((p) => !tracked.has(p))
    if (restore.length) {
      await run(
        root,
        [
          '--literal-pathspecs',
          'checkout',
          '-q',
          '--pathspec-from-file=-',
          '--pathspec-file-nul',
          '--'
        ],
        { stdin: nulList(restore) }
      )
    }
    for (const rel of remove) {
      const file = path.join(root, rel)
      if (fs.existsSync(file)) await trash(file)
    }
  }
  if (conflicts.length) {
    await run(root, ['--literal-pathspecs', 'checkout', '-q', 'HEAD', '--', ...conflicts])
  }
}

// ---------------------------------------------------------------------------
// Remotes: push, pull, fetch

export async function listRemotes(root: string): Promise<string[]> {
  const { stdout } = await run(root, ['remote'])
  return stdout.toString('utf8').split('\n').filter(Boolean)
}

async function preferredRemote(root: string): Promise<string> {
  const remotes = await listRemotes(root)
  if (remotes.length === 0) throw new GitError('No remote is configured for this repository.')
  return remotes.includes('origin') ? 'origin' : remotes[0]
}

async function countRange(root: string, range: string): Promise<number> {
  const { stdout, code } = await run(root, ['rev-list', '--count', range], { okCodes: [128] })
  return code === 0 ? Number.parseInt(stdout.toString('utf8'), 10) || 0 : 0
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export async function push(root: string, state: GitState): Promise<string> {
  if (state.detached) throw new GitError('Create a branch before pushing: HEAD is detached.')
  if (state.unborn || !state.branch) throw new GitError('Make a commit before pushing.')
  const remote = await preferredRemote(root)
  if (state.upstream) {
    const ahead = await countRange(root, '@{upstream}..HEAD')
    await run(root, ['push', '--quiet'])
    return ahead > 0
      ? `Pushed ${plural(ahead, 'commit')} to ${state.upstream}`
      : `${state.upstream} is up to date`
  }
  await run(root, ['push', '--quiet', '--set-upstream', remote, state.branch])
  return `Published ${state.branch} to ${remote}`
}

export async function pull(root: string, state: GitState): Promise<string> {
  if (!state.upstream) throw new GitError('This branch has no upstream to pull from.')
  const behind = await countRange(root, 'HEAD..@{upstream}')
  const ff = await run(root, ['config', '--get', 'pull.ff'], { okCodes: [1] })
  // `--ff` only when the user has not chosen: fast-forward when possible,
  // merge otherwise, instead of git's "specify how to reconcile" refusal.
  const args = ['-c', 'rebase.backend=merge', 'pull', '--quiet']
  if (ff.code === 1) args.push('--ff')
  await run(root, args)
  return behind > 0
    ? `Pulled ${plural(behind, 'commit')} from ${state.upstream}`
    : 'Already up to date'
}

export async function fetch(root: string): Promise<string> {
  const remote = await preferredRemote(root)
  await run(root, ['fetch', '--quiet', '--prune', remote])
  return `Fetched ${remote}`
}

// ---------------------------------------------------------------------------
// Branches

export async function branches(root: string): Promise<GitBranch[]> {
  const { stdout } = await run(root, [
    'for-each-ref',
    '--format=%(refname)%00%(refname:short)%00%(upstream:short)%00%(committerdate:unix)%00%(HEAD)',
    'refs/heads',
    'refs/remotes'
  ])
  const locals: GitBranch[] = []
  const remotes: GitBranch[] = []
  for (const line of stdout.toString('utf8').split('\n')) {
    if (!line) continue
    const [refname, short, upstream, date, head] = line.split('\0')
    const entry: GitBranch = {
      name: short,
      current: head === '*',
      upstream: upstream || null,
      date: (Number.parseInt(date, 10) || 0) * 1000,
      remote: false
    }
    if (refname.startsWith('refs/heads/')) locals.push(entry)
    else if (refname.startsWith('refs/remotes/') && !refname.endsWith('/HEAD')) {
      // `origin/feature` becomes `feature` when no local branch has that name.
      const slash = short.indexOf('/')
      remotes.push({ ...entry, name: slash > 0 ? short.slice(slash + 1) : short, remote: true })
    }
  }
  const localNames = new Set(locals.map((branch) => branch.name))
  const seenRemote = new Set<string>()
  const remoteOnly = remotes.filter((branch) => {
    if (localNames.has(branch.name) || seenRemote.has(branch.name)) return false
    seenRemote.add(branch.name)
    return true
  })
  const byDate = (a: GitBranch, b: GitBranch): number => b.date - a.date
  return [...locals.sort(byDate), ...remoteOnly.sort(byDate)]
}

export async function checkout(root: string, branch: string): Promise<void> {
  // A remote-only name creates the tracking branch (git's own guess), so the
  // same call serves both kinds of row in the picker.
  await run(root, ['checkout', '-q', branch])
}

export async function createBranch(root: string, name: string): Promise<void> {
  const valid = await run(root, ['check-ref-format', '--branch', name], { okCodes: [1] })
  if (valid.code !== 0) throw new GitError(`'${name}' is not a valid branch name.`)
  await run(root, ['checkout', '-q', '-b', name])
}

// ---------------------------------------------------------------------------
// Remote URLs

const REMOTE_PATTERNS = [
  // https://host/owner/repo(.git), with an optional user@ and port
  /^https?:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i,
  // ssh://git@host(:port)/owner/repo(.git)
  /^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i,
  // git@host:owner/repo(.git)
  /^(?:[^@]+@)?([^:/]+):(.+?)(?:\.git)?\/?$/i,
  // git://host/owner/repo(.git)
  /^git:\/\/([^/]+)\/(.+?)(?:\.git)?\/?$/i
]

export function parseRemoteUrl(remote: string): { host: string; path: string } | null {
  for (const pattern of REMOTE_PATTERNS) {
    const match = pattern.exec(remote.trim())
    if (match) return { host: match[1].toLowerCase(), path: match[2] }
  }
  return null
}

export async function remoteInfo(root: string): Promise<GitRemoteInfo> {
  const remotes = await listRemotes(root).catch((): string[] => [])
  if (remotes.length === 0) return { url: null, host: null, name: null }
  const name = remotes.includes('origin') ? 'origin' : remotes[0]
  const { stdout, code } = await run(root, ['remote', 'get-url', name], { okCodes: [2, 128] })
  if (code !== 0) return { url: null, host: null, name }
  const parsed = parseRemoteUrl(stdout.toString('utf8'))
  if (!parsed) return { url: null, host: null, name }
  return { url: `https://${parsed.host}/${parsed.path}`, host: parsed.host, name }
}

// ---------------------------------------------------------------------------
// .gitignore

export async function ignore(root: string, pattern: string): Promise<void> {
  const file = path.join(root, '.gitignore')
  let current: string
  try {
    current = await fsp.readFile(file, 'utf8')
  } catch {
    current = ''
  }
  if (current.split('\n').some((line) => line.trim() === pattern)) return
  const prefix = current.length && !current.endsWith('\n') ? '\n' : ''
  await fsp.appendFile(file, `${prefix}${pattern}\n`, 'utf8')
}

export { EMPTY_TREE }
