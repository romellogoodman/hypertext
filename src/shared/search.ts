// Search and replace semantics shared by main (closed files) and the renderer
// (open buffers), so a match found is exactly what a replace touches.

export interface SearchOptions {
  matchCase: boolean
  wholeWord: boolean
  regex: boolean
  /** Comma-separated globs or paths, relative to the root. Empty means everything. */
  include: string
  exclude: string
}

export interface SearchMatch {
  /** 1-based. */
  line: number
  /** 1-based column of the match start. */
  column: number
  length: number
  /** A window of the line around the match, for the preview. */
  text: string
  /** 0-based offset of `text` within the full line. */
  textStart: number
}

const PREVIEW_BEFORE = 80
const PREVIEW_AFTER = 120

export interface SearchFileResult {
  /** Relative to the root, forward slashes. */
  path: string
  matches: SearchMatch[]
}

export interface SearchRequest {
  id: number
  query: string
  options: SearchOptions
}

export interface SearchDone {
  id: number
  fileCount: number
  matchCount: number
  truncated: boolean
  cancelled: boolean
}

export const MAX_MATCHES = 5000

export function buildSearchRegex(query: string, options: SearchOptions): RegExp | null {
  if (!query) return null
  let source = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (options.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`
  try {
    return new RegExp(source, options.matchCase ? 'gu' : 'giu')
  } catch {
    return null
  }
}

/** The replacement string for String.replace: literal unless regex mode. */
export function replacementFor(replacement: string, options: SearchOptions): string {
  return options.regex ? replacement : replacement.replace(/\$/g, '$$$$')
}

/** Every match on every line of `text`. */
export function findMatches(text: string, regex: RegExp, limit: number): SearchMatch[] {
  const matches: SearchMatch[] = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length && matches.length < limit; i++) {
    const line = lines[i]
    regex.lastIndex = 0
    let hit: RegExpExecArray | null
    while ((hit = regex.exec(line)) !== null) {
      // Never ship whole lines: a minified bundle is one multi-megabyte line.
      const textStart = Math.max(0, hit.index - PREVIEW_BEFORE)
      const textEnd = Math.min(line.length, hit.index + hit[0].length + PREVIEW_AFTER)
      matches.push({
        line: i + 1,
        column: hit.index + 1,
        length: hit[0].length,
        text: line.slice(textStart, textEnd),
        textStart
      })
      if (hit[0].length === 0) regex.lastIndex++
      if (matches.length >= limit) break
    }
  }
  return matches
}

/** Split "a, b,c" style pattern lists. */
export function splitPatterns(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
}
