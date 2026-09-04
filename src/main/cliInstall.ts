import { existsSync, promises as fs } from 'fs'
import os from 'os'
import path from 'path'

// Installing the `hypertext` command: a two-line shell script that runs the
// CLI entry with the app's own binary in Node mode. Used by the app menu
// (Help > Install hypertext Command) and by `hypertext --install`. No
// Electron imports: this also runs under ELECTRON_RUN_AS_NODE.

const COMMAND = 'hypertext'
const APP = 'hypertext.app'

/** Where scripts/install-mac.mjs puts the app, in order of preference. Keep in step with it. */
export function installDirs(): string[] {
  return ['/Applications', path.join(os.homedir(), 'Documents')]
}

/** The installed app, for the dev build; the packaged app finds itself from its executable. */
export function installedBundle(): string {
  const bundles = installDirs().map((dir) => path.join(dir, APP))
  return bundles.find((bundle) => existsSync(bundle)) ?? bundles[0]
}

/** Directories that are on a typical PATH, in order of preference. */
function candidateDirs(): string[] {
  return ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin')]
}

export function cliScript(appBundle: string): string {
  const exe = path.join(appBundle, 'Contents', 'MacOS', COMMAND)
  const entry = path.join(
    appBundle,
    'Contents',
    'Resources',
    'app.asar.unpacked',
    'out',
    'main',
    'cli.js'
  )
  return [
    '#!/bin/sh',
    `# The ${COMMAND} command line. Installed by ${COMMAND}; run "${COMMAND} --install" again if the app moves.`,
    `ELECTRON_RUN_AS_NODE=1 exec "${exe}" "${entry}" "$@"`,
    ''
  ].join('\n')
}

async function writable(dir: string): Promise<boolean> {
  try {
    await fs.access(dir, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

export interface InstallResult {
  path: string
  /** Set when the chosen directory may not be on PATH. */
  note: string | null
}

export async function installCli(appBundle: string): Promise<InstallResult> {
  if (process.platform !== 'darwin') {
    throw new Error('The command installer only knows macOS for now')
  }
  const [homebrew, local, user] = candidateDirs()
  let dir: string
  let note: string | null = null
  if (await writable(homebrew)) dir = homebrew
  else if (await writable(local)) dir = local
  else {
    dir = user
    await fs.mkdir(dir, { recursive: true })
    note = `Add ${dir} to your PATH, for example: export PATH="${dir}:$PATH" in ~/.zshrc`
  }
  const target = path.join(dir, COMMAND)
  await fs.writeFile(target, cliScript(appBundle), { mode: 0o755 })
  await fs.chmod(target, 0o755)
  return { path: target, note }
}

/** Remove every copy we may have installed. Returns the paths removed. */
export async function uninstallCli(): Promise<string[]> {
  const removed: string[] = []
  for (const dir of candidateDirs()) {
    const target = path.join(dir, COMMAND)
    try {
      const text = await fs.readFile(target, 'utf8')
      if (!text.includes('ELECTRON_RUN_AS_NODE=1')) continue
      await fs.rm(target)
      removed.push(target)
    } catch {
      // Not there, or not ours.
    }
  }
  return removed
}
