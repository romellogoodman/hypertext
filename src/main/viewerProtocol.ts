import { net, protocol } from 'electron'
import path from 'path'
import { pathToFileURL } from 'url'
import { FILE_SCHEME, mimeType } from '../shared/viewers'
import { getRoot, insideRoot } from './fs'
import { showBlob } from './git'

// The `hypertext-file:` scheme: how the renderer shows images and PDFs it
// is not allowed to read itself. Every request passes the same root check
// as the file operations in fs.ts; anything outside it is refused. With
// `?rev=<commit>` the bytes come from git instead of the disk, which is how
// the diff view shows the old side of a changed image.

const REVISION = /^(HEAD|[0-9a-f]{4,40})(\^|~\d+)?$/i

/** Must run before the app is ready. */
export function registerViewerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: FILE_SCHEME, privileges: { standard: true, secure: true, stream: true } }
  ])
}

export function serveViewerFiles(): void {
  protocol.handle(FILE_SCHEME, async (request) => {
    let file: string
    let rev: string | null
    try {
      const url = new URL(request.url)
      file = insideRoot(decodeURIComponent(url.pathname))
      rev = url.searchParams.get('rev')
    } catch {
      return new Response(null, { status: 403 })
    }
    const headers = { 'Content-Type': mimeType(file), 'Cache-Control': 'no-store' }
    if (rev) {
      const root = getRoot()
      if (!root || !REVISION.test(rev) || !file.startsWith(root + path.sep)) {
        return new Response(null, { status: 403 })
      }
      const rel = path.relative(root, file).split(path.sep).join('/')
      const blob = await showBlob(root, rev, rel).catch(() => null)
      if (!blob) return new Response(null, { status: 404 })
      return new Response(new Uint8Array(blob), { status: 200, headers })
    }
    try {
      const response = await net.fetch(pathToFileURL(file).href)
      if (!response.ok) return new Response(null, { status: 404 })
      return new Response(response.body, { status: 200, headers })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}
