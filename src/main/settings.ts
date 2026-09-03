import { app } from 'electron'
import { promises as fs } from 'fs'
import path from 'path'
import { DEFAULT_SETTINGS, normalizeSettings, type Settings } from '../shared/settings'
import { log } from './log'

let current: Settings = DEFAULT_SETTINGS

export function settingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json')
}

export async function loadSettings(): Promise<Settings> {
  try {
    current = normalizeSettings(JSON.parse(await fs.readFile(settingsPath(), 'utf8')))
  } catch {
    current = DEFAULT_SETTINGS
  }
  return current
}

export function getSettings(): Settings {
  return current
}

/** Merge `patch` in, write the file, and return the full settings. */
export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  current = normalizeSettings({ ...current, ...patch })
  try {
    const target = settingsPath()
    await fs.mkdir(path.dirname(target), { recursive: true })
    // Write then rename so nobody reading the file (the editor itself, or a
    // test polling it) ever sees a half-written JSON document.
    const temp = `${target}.${process.pid}.tmp`
    await fs.writeFile(temp, JSON.stringify(current, null, 2) + '\n', 'utf8')
    await fs.rename(temp, target)
  } catch (error) {
    log('settings save failed', error)
  }
  return current
}
