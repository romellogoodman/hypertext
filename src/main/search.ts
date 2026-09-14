import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import { Worker } from 'worker_threads'
import picomatch from 'picomatch'
import { app, type WebContents } from 'electron'
import {
  MAX_MATCHES,
  buildSearchRegex,
  replacementFor,
  splitPatterns,
  type SearchDone,
  type SearchFileResult,
  type SearchOptions,
  type SearchRequest
} from '../shared/search'
import { readSearchableText } from './textFile'
import type { SearchJob, SearchJobResult } from './searchWorker'
import { log } from './log'

const CHUNK_FILES = 48
const BATCH_MS = 80
const IDLE_SHUTDOWN_MS = 60_000

// Include and exclude fields accept VS Code style globs. A bare name matches
// at any depth and, for folders, everything beneath it.
export function makePathFilter(include: string, exclude: string): (rel: string) => boolean {
  const expand = (pattern: string): string[] => {
    const clean = pattern.replace(/^\.\//, '').replace(/\/+$/, '')
    if (!clean) return []
    const variants = [clean, `${clean}/**`]
    if (!clean.startsWith('**')) variants.push(`**/${clean}`, `**/${clean}/**`)
    return variants
  }
  const includes = splitPatterns(include).flatMap(expand)
  const excludes = splitPatterns(exclude).flatMap(expand)
  const isIncluded = includes.length ? picomatch(includes, { dot: true }) : () => true
  const isExcluded = excludes.length ? picomatch(excludes, { dot: true }) : () => false
  return (rel) => isIncluded(rel) && !isExcluded(rel)
}

// Filtering 100k paths through picomatch costs ~100 ms; the same include and
// exclude over the same index gives the same answer.
let filterCache: {
  include: string
  exclude: string
  files: readonly string[]
  result: string[]
} | null = null

function filteredFiles(files: readonly string[], include: string, exclude: string): string[] {
  if (
    filterCache &&
    filterCache.files === files &&
    filterCache.include === include &&
    filterCache.exclude === exclude
  ) {
    return filterCache.result
  }
  const result = include || exclude ? files.filter(makePathFilter(include, exclude)) : [...files]
  filterCache = { include, exclude, files, result }
  return result
}

// Scanning runs in worker threads so the main process (IPC, dialogs, the
// watcher) stays responsive; a folder-wide search used to block it for up to
// two seconds. Workers start on the first search and exit after a minute idle.
class SearchPool {
  private workers: Worker[] = []
  private pending = new Map<number, (result: SearchJobResult) => void>()
  private nextJob = 1
  private idleTimer: NodeJS.Timeout | null = null

  private workerPath(): string {
    const file = path.join(__dirname, 'searchWorker.js')
    return app.isPackaged ? file.replace('app.asar', 'app.asar.unpacked') : file
  }

  private ensure(): Worker[] {
    if (this.workers.length === 0) {
      const count = Math.max(2, Math.min(8, os.cpus().length - 2))
      for (let i = 0; i < count; i++) {
        const worker = new Worker(this.workerPath())
        worker.on('message', (result: SearchJobResult) => {
          const resolve = this.pending.get(result.id)
          this.pending.delete(result.id)
          resolve?.(result)
        })
        worker.on('error', (error) => log('search worker', error))
        worker.unref()
        this.workers.push(worker)
      }
    }
    this.touch()
    return this.workers
  }

  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => this.shutdown(), IDLE_SHUTDOWN_MS)
  }

  shutdown(): void {
    for (const worker of this.workers) void worker.terminate()
    this.workers = []
    this.pending.clear()
  }

  private runJob(worker: Worker, job: Omit<SearchJob, 'id'>): Promise<SearchJobResult> {
    const id = this.nextJob++
    return new Promise((resolve) => {
      this.pending.set(id, resolve)
      worker.postMessage({ ...job, id } satisfies SearchJob)
    })
  }

  /** Scan `files` in chunks across the pool, calling `onChunk` as results arrive. */
  async scan(
    root: string,
    files: string[],
    query: string,
    options: SearchOptions,
    isCancelled: () => boolean,
    remaining: () => number,
    onChunk: (result: SearchJobResult) => void
  ): Promise<void> {
    const workers = this.ensure()
    let next = 0
    const lane = async (worker: Worker): Promise<void> => {
      while (next < files.length && !isCancelled() && remaining() > 0) {
        const chunk = files.slice(next, next + CHUNK_FILES)
        next += CHUNK_FILES
        const result = await this.runJob(worker, {
          root,
          files: chunk,
          query,
          options,
          limit: remaining()
        })
        if (!isCancelled()) onChunk(result)
      }
    }
    await Promise.all(workers.map(lane))
    this.touch()
  }
}

const pool = new SearchPool()
/** The running search per window, keyed by WebContents id. */
const active = new Map<number, { id: number; cancelled: boolean }>()

export function cancelSearch(sender: WebContents, id?: number): void {
  const current = active.get(sender.id)
  if (current && (id === undefined || current.id === id)) current.cancelled = true
}

export function shutdownSearch(): void {
  pool.shutdown()
}

/**
 * Search `files` (relative to `root`) and stream results to the renderer as
 * `search-results` batches, then one `search-done`. A new search cancels the
 * previous one.
 */
export async function runSearch(
  sender: WebContents,
  root: string,
  files: readonly string[],
  request: SearchRequest
): Promise<void> {
  cancelSearch(sender)
  const state = { id: request.id, cancelled: false }
  active.set(sender.id, state)
  const done: SearchDone = {
    id: request.id,
    fileCount: 0,
    matchCount: 0,
    truncated: false,
    cancelled: false
  }
  if (!buildSearchRegex(request.query, request.options)) {
    sender.send('search-done', done)
    return
  }
  const queue = filteredFiles(files, request.options.include, request.options.exclude)
  let batch: SearchFileResult[] = []
  let lastFlush = Date.now()
  const flush = (): void => {
    if (batch.length && !state.cancelled && !sender.isDestroyed()) {
      sender.send('search-results', { id: request.id, files: batch })
    }
    batch = []
    lastFlush = Date.now()
  }
  try {
    await pool.scan(
      root,
      queue,
      request.query,
      request.options,
      () => state.cancelled,
      () => MAX_MATCHES - done.matchCount,
      (result) => {
        for (const file of result.results) {
          if (done.matchCount >= MAX_MATCHES) break
          const room = MAX_MATCHES - done.matchCount
          const matches = file.matches.length > room ? file.matches.slice(0, room) : file.matches
          done.fileCount++
          done.matchCount += matches.length
          batch.push(matches === file.matches ? file : { path: file.path, matches })
        }
        if (done.matchCount >= MAX_MATCHES) done.truncated = true
        if (batch.length >= CHUNK_FILES || Date.now() - lastFlush > BATCH_MS) flush()
      }
    )
  } catch (error) {
    log('search failed', error)
  }
  done.cancelled = state.cancelled
  if (!state.cancelled) flush()
  if (active.get(sender.id) === state) active.delete(sender.id)
  if (!sender.isDestroyed()) sender.send('search-done', done)
}

export interface ReplaceRequest {
  query: string
  options: SearchOptions
  replacement: string
  /** Relative paths to rewrite on disk. */
  paths: string[]
}

/** Rewrite closed files on disk. Returns how many files changed. */
export async function replaceInFiles(root: string, request: ReplaceRequest): Promise<number> {
  const regex = buildSearchRegex(request.query, request.options)
  if (!regex) return 0
  const replacement = replacementFor(request.replacement, request.options)
  let changed = 0
  for (const rel of request.paths) {
    const file = path.join(root, rel)
    const text = await readSearchableText(file)
    if (text === null) continue
    const updated = text.replace(regex, replacement)
    if (updated !== text) {
      await fs.writeFile(file, updated, 'utf8')
      changed++
    }
  }
  return changed
}
