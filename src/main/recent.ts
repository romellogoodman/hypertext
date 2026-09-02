import { app } from 'electron'
import { promises as fs } from 'fs'
import path from 'path'

const MAX_RECENT = 10

// Recently opened folders, newest first, kept in userData so the list
// survives relaunches. Consumers rebuild the app menu when it changes.
let folders: string[] = []
let file = ''

export async function loadRecent(): Promise<string[]> {
  file = path.join(app.getPath('userData'), 'recent-folders.json')
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'))
    folders = Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string') : []
  } catch {
    folders = []
  }
  return folders
}

export function recentFolders(): readonly string[] {
  return folders
}

export async function addRecent(folder: string): Promise<void> {
  folders = [folder, ...folders.filter((entry) => entry !== folder)].slice(0, MAX_RECENT)
  await save()
}

export async function clearRecent(): Promise<void> {
  folders = []
  await save()
}

async function save(): Promise<void> {
  if (!file) return
  try {
    await fs.writeFile(file, JSON.stringify(folders, null, 2), 'utf8')
  } catch {
    // Losing the recent list is not worth surfacing.
  }
}
