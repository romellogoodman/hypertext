import { app, ipcMain, type BrowserWindow } from 'electron'
import { promises as fs } from 'fs'
import net from 'net'
import type { CliOpenRequest } from '../shared/types'
import type { PathTarget } from '../shared/cli'
import { socketPathFor } from './cliPaths'
import * as store from './fs'
import { log } from './log'
import { focus, whenReady } from './windows'

// The app's side of the `hypertext` command (src/main/cli.ts). One JSON line
// in per connection: paths to open, plus --wait, --reveal and standard input.
// Main classifies the paths, picks the window (see windows.ts), and hands
// the request to that renderer, which owns the opening; the renderer
// answers with what it opened, and every window reports its open tabs
// whenever they change so --wait can finish when the tabs close.

interface Incoming {
  v: number
  cwd: string
  paths: PathTarget[]
  wait: boolean
  reveal: boolean
  stdinFile: string | null
}

interface Waiter {
  socket: net.Socket
  paths: Set<string>
}

let nextId = 1
const replies = new Map<number, (opened: string[]) => void>()
const waiters: Waiter[] = []
/** Open tab paths per window, keyed by WebContents id. */
const openPaths = new Map<number, Set<string>>()

function isOpen(path: string): boolean {
  for (const paths of openPaths.values()) if (paths.has(path)) return true
  return false
}

function send(socket: net.Socket, reply: Record<string, unknown>): void {
  if (!socket.destroyed) socket.write(`${JSON.stringify(reply)}\n`)
}

function settleWaiters(): void {
  for (const waiter of [...waiters]) {
    if ([...waiter.paths].some(isOpen)) continue
    waiters.splice(waiters.indexOf(waiter), 1)
    send(waiter.socket, { done: true })
    waiter.socket.end()
  }
}

async function classify(target: PathTarget): Promise<CliOpenRequest['paths'][number]> {
  let kind: 'directory' | 'file' | 'missing' = 'missing'
  try {
    kind = (await fs.stat(target.path)).isDirectory() ? 'directory' : 'file'
  } catch {
    // Does not exist yet: opens as an empty buffer and is created on save.
  }
  if (kind !== 'directory') store.allowPath(target.path)
  return { ...target, kind }
}

async function readAndDelete(file: string): Promise<string> {
  try {
    return await fs.readFile(file, 'utf8')
  } finally {
    await fs.rm(file, { force: true })
  }
}

async function handleRequest(
  message: Incoming,
  socket: net.Socket,
  windowFor: (paths: string[]) => BrowserWindow
): Promise<void> {
  const win = windowFor(message.paths.map((target) => target.path))
  focus(win)
  const contents = await whenReady(win)
  const request: CliOpenRequest = {
    id: nextId++,
    paths: await Promise.all(message.paths.map(classify)),
    untitled: message.stdinFile ? await readAndDelete(message.stdinFile) : null,
    reveal: Boolean(message.reveal)
  }
  if (request.paths.length === 0 && request.untitled === null) {
    send(socket, { ok: true, opened: [] })
    socket.end()
    return
  }
  const opened = await new Promise<string[]>((resolve) => {
    replies.set(request.id, resolve)
    contents.send('cli-open', request)
    setTimeout(() => {
      if (replies.delete(request.id)) resolve([])
    }, 30_000)
  })
  send(socket, { ok: true, opened })
  if (message.wait && opened.length > 0) {
    waiters.push({ socket, paths: new Set(opened) })
    settleWaiters()
  } else {
    socket.end()
  }
}

function handleConnection(socket: net.Socket, windowFor: (paths: string[]) => BrowserWindow): void {
  let buffered = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    buffered += chunk
    const newline = buffered.indexOf('\n')
    if (newline < 0) return
    const line = buffered.slice(0, newline)
    buffered = ''
    let message: Incoming
    try {
      message = JSON.parse(line) as Incoming
    } catch {
      send(socket, { error: 'Bad request' })
      socket.end()
      return
    }
    handleRequest(message, socket, windowFor).catch((error: unknown) => {
      send(socket, { error: error instanceof Error ? error.message : String(error) })
      socket.end()
    })
  })
  socket.on('close', () => {
    const index = waiters.findIndex((waiter) => waiter.socket === socket)
    if (index >= 0) waiters.splice(index, 1)
  })
  socket.on('error', () => {})
}

export function startCliServer(windowFor: (paths: string[]) => BrowserWindow): void {
  ipcMain.on('cli-opened', (_event, id: number, opened: string[]) => {
    replies.get(id)?.(Array.isArray(opened) ? opened : [])
    replies.delete(id)
  })
  ipcMain.on('open-paths', (event, paths: string[]) => {
    openPaths.set(event.sender.id, new Set(Array.isArray(paths) ? paths : []))
    event.sender.once('destroyed', () => {
      openPaths.delete(event.sender.id)
      settleWaiters()
    })
    settleWaiters()
  })

  const socketPath = socketPathFor(app.getPath('userData'))
  const server = net.createServer((socket) => handleConnection(socket, windowFor))
  server.on('error', (error) => log('cli server', error))
  const clean = (): Promise<void> =>
    process.platform === 'win32' ? Promise.resolve() : fs.rm(socketPath, { force: true })
  void clean().then(() => server.listen(socketPath))
  app.on('will-quit', () => {
    server.close()
    void clean()
  })
}
