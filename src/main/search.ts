import { promises as fs } from 'fs'
import path from 'path'
import picomatch from 'picomatch'
import type { WebContents } from 'electron'
import {
  MAX_MATCHES,
  buildSearchRegex,
  findMatches,
  replacementFor,
  splitPatterns,
  type SearchDone,
  type SearchFileResult,
  type SearchOptions,
  type SearchRequest
} from '../shared/search'

const MAX_FILE_BYTES = 1024 * 1024
const CONCURRENCY = 16
const BATCH_FILES = 40
const BATCH_MS = 80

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

function looksBinary(buffer: Buffer): boolean {
  const limit = Math.min(buffer.length, 8000)
  for (let i = 0; i < limit; i++) if (buffer[i] === 0) return true
  return false
}

async function readText(file: string): Promise<string | null> {
  try {
    const stat = await fs.stat(file)
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null
    const buffer = await fs.readFile(file)
    if (looksBinary(buffer)) return null
    return buffer.toString('utf8')
  } catch {
    return null
  }
}

let active: { id: number; cancelled: boolean } | null = null

export function cancelSearch(id?: number): void {
  if (active && (id === undefined || active.id === id)) active.cancelled = true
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
  cancelSearch()
  const state = { id: request.id, cancelled: false }
  active = state
  const regex = buildSearchRegex(request.query, request.options)
  const done: SearchDone = {
    id: request.id,
    fileCount: 0,
    matchCount: 0,
    truncated: false,
    cancelled: false
  }
  if (!regex) {
    sender.send('search-done', done)
    return
  }
  const accept = makePathFilter(request.options.include, request.options.exclude)
  const queue = files.filter(accept)
  let batch: SearchFileResult[] = []
  let lastFlush = Date.now()
  const flush = (): void => {
    if (batch.length && !state.cancelled)
      sender.send('search-results', { id: request.id, files: batch })
    batch = []
    lastFlush = Date.now()
  }

  let next = 0
  const worker = async (): Promise<void> => {
    while (next < queue.length && !state.cancelled && !done.truncated) {
      const rel = queue[next++]
      const text = await readText(path.join(root, rel))
      if (text === null) continue
      const matches = findMatches(
        text,
        new RegExp(regex.source, regex.flags),
        MAX_MATCHES - done.matchCount
      )
      if (!matches.length) continue
      done.fileCount++
      done.matchCount += matches.length
      if (done.matchCount >= MAX_MATCHES) done.truncated = true
      batch.push({ path: rel, matches })
      if (batch.length >= BATCH_FILES || Date.now() - lastFlush > BATCH_MS) flush()
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  if (state.cancelled) {
    done.cancelled = true
  } else {
    flush()
  }
  if (active === state) active = null
  sender.send('search-done', done)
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
    const text = await readText(file)
    if (text === null) continue
    const updated = text.replace(regex, replacement)
    if (updated !== text) {
      await fs.writeFile(file, updated, 'utf8')
      changed++
    }
  }
  return changed
}
