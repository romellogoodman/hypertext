import { promises as fs } from 'fs'
import path from 'path'
import type { DirEntry } from '../shared/types'

const MAX_FILE_BYTES = 20 * 1024 * 1024

// The renderer may only touch paths inside the folder it opened. `root` is set
// by the open-folder IPC handler and checked on every filesystem call.
let root: string | null = null
/** Files the user picked in a native dialog; editable even outside the root. */
const chosen = new Set<string>()

export function allowPath(target: string): string {
  const resolved = path.resolve(target)
  chosen.add(resolved)
  return resolved
}

export function setRoot(dir: string): string {
  root = path.resolve(dir)
  return root
}

function assertInsideRoot(target: string): string {
  if (chosen.has(path.resolve(target))) return path.resolve(target)
  if (!root) throw new Error('No folder is open')
  const resolved = path.resolve(target)
  if (chosen.has(resolved)) return resolved
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error(`Path is outside the open folder: ${target}`)
  }
  return resolved
}

function compareEntries(a: DirEntry, b: DirEntry): number {
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
  const aDot = a.name.startsWith('.')
  const bDot = b.name.startsWith('.')
  if (aDot !== bDot) return aDot ? -1 : 1
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
}

export async function readDir(dir: string): Promise<DirEntry[]> {
  const target = assertInsideRoot(dir)
  const dirents = await fs.readdir(target, { withFileTypes: true })
  const entries = await Promise.all(
    // `.git` is internal state, never something to edit; hide it like VS Code does.
    dirents
      .filter((dirent) => dirent.name !== '.git')
      .map(async (dirent): Promise<DirEntry> => {
        const entryPath = path.join(target, dirent.name)
        let isDirectory = dirent.isDirectory()
        if (dirent.isSymbolicLink()) {
          try {
            isDirectory = (await fs.stat(entryPath)).isDirectory()
          } catch {
            isDirectory = false
          }
        }
        return { name: dirent.name, path: entryPath, isDirectory }
      })
  )
  return entries.sort(compareEntries)
}

function looksBinary(buffer: Buffer): boolean {
  const limit = Math.min(buffer.length, 8000)
  for (let i = 0; i < limit; i++) if (buffer[i] === 0) return true
  return false
}

export async function readFile(file: string): Promise<string> {
  const target = assertInsideRoot(file)
  const stat = await fs.stat(target)
  if (stat.size > MAX_FILE_BYTES) {
    throw new Error(`File is too large to open (${(stat.size / 1048576).toFixed(1)} MB)`)
  }
  const buffer = await fs.readFile(target)
  if (looksBinary(buffer)) throw new Error('This file looks like binary data')
  return buffer.toString('utf8')
}

export async function writeFile(file: string, content: string): Promise<void> {
  const target = assertInsideRoot(file)
  await fs.writeFile(target, content, 'utf8')
}

export async function createFile(file: string): Promise<void> {
  const target = assertInsideRoot(file)
  await fs.writeFile(target, '', { encoding: 'utf8', flag: 'wx' })
}

export async function createDirectory(dir: string): Promise<void> {
  const target = assertInsideRoot(dir)
  await fs.mkdir(target)
}

export async function renamePath(from: string, to: string): Promise<void> {
  const source = assertInsideRoot(from)
  const target = assertInsideRoot(to)
  try {
    await fs.access(target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    await fs.rename(source, target)
    return
  }
  throw new Error(`${path.basename(target)} already exists`)
}

export async function removePath(target: string): Promise<void> {
  await fs.rm(assertInsideRoot(target), { recursive: true, force: true })
}

export function insideRoot(target: string): string {
  return assertInsideRoot(target)
}

export function getRoot(): string | null {
  return root
}
