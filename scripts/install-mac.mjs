// Install the packaged app and the `hypertext` command (run `npm run build:mac` first).
//
//   node scripts/install-mac.mjs
//
// Moves dist/mac*/hypertext.app into /Applications, or into ~/Documents when
// /Applications cannot be written to, then runs the copy's own CLI with
// --install so the `hypertext` command points at it. Moving, not copying:
// Launch Services registers every copy of a bundle id, and with two of the
// same version a double-clicked file can open the one in dist, a second
// hypertext in the Dock beside the pinned one. Exits non-zero if there
// is no build, nowhere to put it, or a step fails.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const APP = 'hypertext.app'
const LSREGISTER =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'
const projectRoot = path.resolve(import.meta.dirname, '..')

/** Where the app may go, in order of preference. Keep in step with installDirs in src/main/cliInstall.ts. */
export function installDirs() {
  return ['/Applications', path.join(os.homedir(), 'Documents')]
}

function writable(target) {
  try {
    fs.accessSync(target, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** The first directory we can write to and replace any existing copy in, or null. */
export function chooseDir(dirs) {
  for (const dir of dirs) {
    const existing = path.join(dir, APP)
    if (writable(dir) && (!fs.existsSync(existing) || writable(existing))) return dir
  }
  return null
}

function builtApp() {
  const dist = path.join(projectRoot, 'dist')
  const arch = fs.existsSync(dist)
    ? fs
        .readdirSync(dist)
        .find((name) => name.startsWith('mac') && fs.existsSync(path.join(dist, name, APP)))
    : undefined
  if (!arch) throw new Error(`No ${APP} under dist/mac*. Run npm run build:mac first.`)
  return path.join(dist, arch, APP)
}

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.status !== 0) {
    throw new Error(`${path.basename(command)} exited with ${result.status ?? result.signal}`)
  }
}

function main() {
  const source = builtApp()
  const dirs = installDirs()
  const dir = chooseDir(dirs)
  if (!dir) throw new Error(`Nowhere to install: cannot write to ${dirs.join(' or ')}.`)
  if (dir !== dirs[0]) console.log(`${dirs[0]} cannot be written to; installing to ${dir} instead.`)
  const bundle = path.join(dir, APP)
  fs.rmSync(bundle, { recursive: true, force: true })
  // mv keeps the bundle's symlinks and extended attributes, even across volumes.
  run('mv', [source, dir])
  // Forget the path in dist. Best effort: lsregister exits 1 (-10814) when
  // the path is gone and was never registered, which is the state we want.
  spawnSync(LSREGISTER, ['-u', source], { stdio: 'ignore' })
  run(LSREGISTER, ['-f', bundle])
  const cli = path.join(
    bundle,
    'Contents',
    'Resources',
    'app.asar.unpacked',
    'out',
    'main',
    'cli.js'
  )
  run(path.join(bundle, 'Contents', 'MacOS', 'hypertext'), [cli, '--install'], {
    ELECTRON_RUN_AS_NODE: '1'
  })
  console.log(`Installed ${bundle}`)
  const leftover = path.join(dirs[0], APP)
  if (dir !== dirs[0] && fs.existsSync(leftover)) {
    console.log(`Left ${leftover} in place; the hypertext command now points at the new copy.`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main()
  } catch (err) {
    console.error(err.message)
    process.exit(1)
  }
}
