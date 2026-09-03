import { app } from 'electron'
import { createHash } from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'
import type { Backup } from '../shared/types'
import { log } from './log'

// Hot exit. Every dirty buffer is mirrored here as one JSON file named by a
// hash of its path, so nothing about the path itself reaches the file
// system. The renderer writes shortly after each change, deletes on save or
// close, and gets one last chance to write before the window closes.

function backupsDir(): string {
  return path.join(app.getPath('userData'), 'backups')
}

function fileFor(target: string): string {
  return path.join(backupsDir(), `${createHash('sha1').update(target).digest('hex')}.json`)
}

export async function writeBackup(target: string, content: string): Promise<void> {
  const file = fileFor(target)
  const temp = `${file}.${process.pid}.tmp`
  const backup: Backup = { path: target, content, savedAt: Date.now() }
  await fs.mkdir(backupsDir(), { recursive: true })
  await fs.writeFile(temp, JSON.stringify(backup), 'utf8')
  await fs.rename(temp, file)
}

export async function deleteBackup(target: string): Promise<void> {
  await fs.rm(fileFor(target), { force: true })
}

/** Every backup on disk, oldest first. Unreadable files are dropped. */
export async function listBackups(): Promise<Backup[]> {
  let names: string[]
  try {
    names = await fs.readdir(backupsDir())
  } catch {
    return []
  }
  const backups: Backup[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const file = path.join(backupsDir(), name)
    try {
      const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<Backup>
      if (typeof parsed.path === 'string' && typeof parsed.content === 'string') {
        backups.push({ path: parsed.path, content: parsed.content, savedAt: parsed.savedAt ?? 0 })
        continue
      }
    } catch (error) {
      log(`backup unreadable: ${file}`, error)
    }
    await fs.rm(file, { force: true })
  }
  return backups.sort((a, b) => a.savedAt - b.savedAt)
}
