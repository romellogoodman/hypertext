import { parentPort } from 'worker_threads'
import path from 'path'
import {
  buildSearchRegex,
  findMatches,
  type SearchFileResult,
  type SearchOptions
} from '../shared/search'
import { readSearchableText } from './textFile'

// One search worker: receives a chunk of relative paths, reads and scans
// them, and posts the matches back. Runs the same regex code as the renderer
// (src/shared/search.ts) so a match found is exactly what Replace touches.

export interface SearchJob {
  id: number
  root: string
  files: string[]
  query: string
  options: SearchOptions
  /** Stop after this many matches in this chunk. */
  limit: number
}

export interface SearchJobResult {
  id: number
  results: SearchFileResult[]
  matchCount: number
}

parentPort?.on('message', async (job: SearchJob) => {
  const regex = buildSearchRegex(job.query, job.options)
  const results: SearchFileResult[] = []
  let matchCount = 0
  if (regex) {
    for (const rel of job.files) {
      if (matchCount >= job.limit) break
      const text = await readSearchableText(path.join(job.root, rel))
      if (text === null) continue
      const matches = findMatches(text, regex, job.limit - matchCount)
      if (matches.length) {
        results.push({ path: rel, matches })
        matchCount += matches.length
      }
    }
  }
  parentPort?.postMessage({ id: job.id, results, matchCount } satisfies SearchJobResult)
})
