import { promises as fs } from 'fs'

const MAX_SEARCH_FILE_BYTES = 1024 * 1024

function looksBinary(buffer: Buffer): boolean {
  const limit = Math.min(buffer.length, 8000)
  for (let i = 0; i < limit; i++) if (buffer[i] === 0) return true
  return false
}

/** Text of a file for searching, or null if it is too big, binary, or unreadable. */
export async function readSearchableText(file: string): Promise<string | null> {
  try {
    const stat = await fs.stat(file)
    if (!stat.isFile() || stat.size > MAX_SEARCH_FILE_BYTES) return null
    const buffer = await fs.readFile(file)
    if (looksBinary(buffer)) return null
    return buffer.toString('utf8')
  } catch {
    return null
  }
}
