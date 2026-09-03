import { net, protocol } from 'electron'
import { pathToFileURL } from 'url'
import { FILE_SCHEME, mimeType } from '../shared/viewers'
import { insideRoot } from './fs'

// The `hypertext-file:` scheme: how the renderer shows images and PDFs it
// is not allowed to read itself. Every request passes the same root check
// as the file operations in fs.ts; anything outside it is refused.

/** Must run before the app is ready. */
export function registerViewerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: FILE_SCHEME, privileges: { standard: true, secure: true, stream: true } }
  ])
}

export function serveViewerFiles(): void {
  protocol.handle(FILE_SCHEME, async (request) => {
    let file: string
    try {
      file = insideRoot(decodeURIComponent(new URL(request.url).pathname))
    } catch {
      return new Response(null, { status: 403 })
    }
    try {
      const response = await net.fetch(pathToFileURL(file).href)
      if (!response.ok) return new Response(null, { status: 404 })
      return new Response(response.body, {
        status: 200,
        headers: { 'Content-Type': mimeType(file), 'Cache-Control': 'no-store' }
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}
