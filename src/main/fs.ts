import { promises as fs } from 'fs'
import path from 'path'
import type { WebContents } from 'electron'
import type { DirEntry } from '../shared/types'

const MAX_FILE_BYTES = 20 * 1024 * 1024

// The renderer may only touch paths inside the folder its window opened.
// Each window's root is set by the open-folder IPC handler, keyed by the
// window's WebContents id, and checked on every filesystem call from that
// window. The viewer protocol, which cannot tell windows apart, checks
// against every open root instead (insideAnyRoot).
const roots = new Map<number, string>()
/** Files the user picked in a native dialog; editable from any window, even outside every root. */
const chosen = new Set<string>()

export function allowPath(target: string): string {
  const resolved = path.resolve(target)
  chosen.add(resolved)
  return resolved
}

export function setRoot(sender: WebContents, dir: string): string {
  const root = path.resolve(dir)
  roots.set(sender.id, root)
  return root
}

export function clearRoot(senderId: number): void {
  roots.delete(senderId)
}

export function rootOf(sender: WebContents): string | null {
  return roots.get(sender.id) ?? null
}

/** Every window's root, in window creation order. */
export function allRoots(): string[] {
  return [...roots.values()]
}

function inside(root: string, resolved: string): boolean {
  return resolved === root || resolved.startsWith(root + path.sep)
}

/** The open root that contains `target`, or null. */
export function rootContaining(target: string): string | null {
  const resolved = path.resolve(target)
  for (const root of roots.values()) if (inside(root, resolved)) return root
  return null
}

function assertInsideRoot(sender: WebContents, target: string): string {
  const resolved = path.resolve(target)
  if (chosen.has(resolved)) return resolved
  const root = rootOf(sender)
  if (!root) throw new Error('No folder is open')
  if (!inside(root, resolved)) throw new Error(`Path is outside the open folder: ${target}`)
  return resolved
}

/** The check for callers with no window to speak of: any open root, or a chosen file. */
export function insideAnyRoot(target: string): string {
  const resolved = path.resolve(target)
  if (chosen.has(resolved)) return resolved
  if (rootContaining(resolved) === null)
    throw new Error(`Path is outside every open folder: ${target}`)
  return resolved
}

function compareEntries(a: DirEntry, b: DirEntry): number {
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
  const aDot = a.name.startsWith('.')
  const bDot = b.name.startsWith('.')
  if (aDot !== bDot) return aDot ? -1 : 1
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
}

export async function readDir(sender: WebContents, dir: string): Promise<DirEntry[]> {
  const target = assertInsideRoot(sender, dir)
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

export async function readFile(sender: WebContents, file: string): Promise<string> {
  const target = assertInsideRoot(sender, file)
  const stat = await fs.stat(target)
  if (stat.size > MAX_FILE_BYTES) {
    throw new Error(`File is too large to open (${(stat.size / 1048576).toFixed(1)} MB)`)
  }
  const buffer = await fs.readFile(target)
  if (looksBinary(buffer)) throw new Error('This file looks like binary data')
  return buffer.toString('utf8')
}

export async function writeFile(sender: WebContents, file: string, content: string): Promise<void> {
  const target = assertInsideRoot(sender, file)
  await fs.writeFile(target, content, 'utf8')
}

export async function createFile(sender: WebContents, file: string): Promise<void> {
  const target = assertInsideRoot(sender, file)
  await fs.writeFile(target, '', { encoding: 'utf8', flag: 'wx' })
}

export async function createDirectory(sender: WebContents, dir: string): Promise<void> {
  const target = assertInsideRoot(sender, dir)
  await fs.mkdir(target)
}

export async function renamePath(sender: WebContents, from: string, to: string): Promise<void> {
  const source = assertInsideRoot(sender, from)
  const target = assertInsideRoot(sender, to)
  try {
    await fs.access(target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    await fs.rename(source, target)
    return
  }
  throw new Error(`${path.basename(target)} already exists`)
}

export async function removePath(sender: WebContents, target: string): Promise<void> {
  await fs.rm(assertInsideRoot(sender, target), { recursive: true, force: true })
}

export function insideRoot(sender: WebContents, target: string): string {
  return assertInsideRoot(sender, target)
}
