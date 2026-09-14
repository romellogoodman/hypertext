// The `hypertext` command. It runs under ELECTRON_RUN_AS_NODE inside the
// app's own binary (see cliInstall.ts for the two-line shell script), talks
// to the running app over the socket from cliPaths.ts, and launches the app
// first when nothing answers. Keep Electron imports out of here: in Node
// mode `electron` is just a path string.

import { spawn } from 'child_process'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import { CLI_USAGE, parseCliArgs, splitLineColumn, type PathTarget } from '../shared/cli'
import { installCli, installedBundle, uninstallCli } from './cliInstall'
import { defaultEditor, summarizeDefaultEditor } from './defaultEditor'
import { defaultUserData, socketPathFor } from './cliPaths'

declare const __APP_VERSION__: string

/** One request per invocation, as a JSON line. Paths are absolute. */
interface CliRequest {
  v: 1
  cwd: string
  paths: PathTarget[]
  wait: boolean
  reveal: boolean
  /** A temp file holding standard input; the app reads and deletes it. */
  stdinFile: string | null
}

interface CliReply {
  ok?: boolean
  opened?: string[]
  done?: boolean
  error?: string
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

function appBundle(appDir: string | null): string {
  // In Node mode process.execPath is the app binary: <bundle>/Contents/MacOS/hypertext.
  return appDir ? installedBundle() : path.resolve(process.execPath, '../../..')
}

function tryConnect(socketPath: string): Promise<net.Socket | null> {
  return new Promise((resolve) => {
    const socket = net.connect(socketPath)
    socket.once('connect', () => resolve(socket))
    socket.once('error', () => resolve(null))
  })
}

function launchApp(appDir: string | null): void {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const argv = appDir ? [appDir, '--from-cli'] : ['--from-cli']
  const child = spawn(process.execPath, argv, { detached: true, stdio: 'ignore', env })
  child.unref()
}

/** Connect to the running app, starting it if needed. */
async function connect(appDir: string | null): Promise<net.Socket> {
  const socketPath = socketPathFor(defaultUserData())
  const running = await tryConnect(socketPath)
  if (running) return running
  launchApp(appDir)
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    await sleep(150)
    const socket = await tryConnect(socketPath)
    if (socket) return socket
  }
  throw new Error('hypertext did not start')
}

async function buildRequest(args: ReturnType<typeof parseCliArgs>): Promise<CliRequest> {
  const cwd = process.cwd()
  const paths = args.paths.map((arg): PathTarget => {
    const literal = path.resolve(cwd, arg)
    // A file named `a:1` wins over "line 1 of a" unless --goto says otherwise.
    if (!args.goto && fs.existsSync(literal)) return { path: literal }
    const split = splitLineColumn(arg)
    if (split.line === undefined) return { path: literal }
    return { ...split, path: path.resolve(cwd, split.path) }
  })
  let stdinFile: string | null = null
  if (args.stdin) {
    stdinFile = path.join(os.tmpdir(), `hypertext-stdin-${process.pid}.txt`)
    fs.writeFileSync(stdinFile, await readStdin(), 'utf8')
  }
  return { v: 1, cwd, paths, wait: args.wait, reveal: args.reveal, stdinFile }
}

/** Send the request and wait for the answer (and, with --wait, for the tabs to close). */
function talk(socket: net.Socket, request: CliRequest): Promise<number> {
  return new Promise((resolve) => {
    let buffered = ''
    let acknowledged = false
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffered += chunk
      let newline = buffered.indexOf('\n')
      while (newline >= 0) {
        const line = buffered.slice(0, newline)
        buffered = buffered.slice(newline + 1)
        newline = buffered.indexOf('\n')
        let reply: CliReply
        try {
          reply = JSON.parse(line) as CliReply
        } catch {
          continue
        }
        if (reply.error) {
          console.error(reply.error)
          socket.end()
          resolve(1)
          return
        }
        if (reply.ok) acknowledged = true
        if (reply.ok && !request.wait) {
          socket.end()
          resolve(0)
          return
        }
        if (reply.done) {
          socket.end()
          resolve(0)
          return
        }
      }
    })
    socket.on('close', () => resolve(acknowledged ? 0 : 1))
    socket.on('error', () => resolve(1))
    socket.write(`${JSON.stringify(request)}\n`)
  })
}

async function main(): Promise<number> {
  const args = parseCliArgs(process.argv.slice(2))
  if (args.error) {
    console.error(args.error)
    console.error(CLI_USAGE)
    return 2
  }
  if (args.help) {
    console.log(CLI_USAGE)
    return 0
  }
  if (args.version) {
    console.log(__APP_VERSION__)
    return 0
  }
  if (args.install) {
    const bundle = appBundle(args.appDir)
    if (!fs.existsSync(bundle)) {
      console.error(`No app at ${bundle}. Build and install it first (npm run install:mac).`)
      return 1
    }
    const result = await installCli(bundle)
    console.log(`Installed ${result.path}`)
    if (result.note) console.log(result.note)
    return 0
  }
  if (args.uninstall) {
    const removed = await uninstallCli()
    console.log(removed.length ? `Removed ${removed.join(', ')}` : 'Nothing to remove')
    return 0
  }
  if (args.setDefault) {
    const types = await defaultEditor(appBundle(args.appDir), 'set')
    console.log(summarizeDefaultEditor(types))
    return types.every((type) => type.ours) ? 0 : 1
  }
  const request = await buildRequest(args)
  const socket = await connect(args.appDir)
  return talk(socket, request)
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
)
