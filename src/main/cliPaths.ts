import { createHash } from 'crypto'
import os from 'os'
import path from 'path'

// Where the app listens for the `hypertext` command. Both sides derive it
// from the user data directory, so a test run with its own
// HYPERTEXT_USER_DATA talks to its own app. No Electron imports here: the
// CLI script runs under ELECTRON_RUN_AS_NODE, where `electron` is not a module.

const APP_NAME = 'hypertext'

/** What Electron's app.getPath('userData') resolves to, without asking Electron. */
export function defaultUserData(): string {
  const override = process.env.HYPERTEXT_USER_DATA
  if (override) return path.resolve(override)
  const home = os.homedir()
  switch (process.platform) {
    case 'darwin':
      return path.join(home, 'Library', 'Application Support', APP_NAME)
    case 'win32':
      return path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), APP_NAME)
    default:
      return path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, '.config'), APP_NAME)
  }
}

/** A unix socket in the temp dir (or a named pipe on Windows), keyed by user data. */
export function socketPathFor(userData: string): string {
  const key = createHash('sha1').update(path.resolve(userData)).digest('hex').slice(0, 12)
  if (process.platform === 'win32') return `\\\\.\\pipe\\${APP_NAME}-${key}`
  return path.join(os.tmpdir(), `${APP_NAME}-${key}.sock`)
}
