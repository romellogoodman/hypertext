// Files that open in a viewer instead of the editor, and the scheme the
// renderer loads them through. Shared so main serves exactly what the
// renderer asks to show.

export const FILE_SCHEME = 'hypertext-file'

export type ViewerKind = 'image' | 'pdf'

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif'
}

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdx'])

export function extensionOf(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/**
 * Which viewer shows this file, or null for anything the editor handles as
 * text. An SVG is text: it opens in the editor and has a preview instead.
 */
export function viewerKind(path: string): ViewerKind | null {
  const extension = extensionOf(path)
  if (extension === 'svg') return null
  if (extension in IMAGE_TYPES) return 'image'
  if (extension === 'pdf') return 'pdf'
  return null
}

export type PreviewKind = 'markdown' | 'svg'

/** Text files with a rendered preview in the same tab (Toggle Preview). */
export function previewKind(path: string): PreviewKind | null {
  const extension = extensionOf(path)
  if (MARKDOWN_EXTENSIONS.has(extension)) return 'markdown'
  if (extension === 'svg') return 'svg'
  return null
}

/** Content type the scheme handler sends; anything unknown goes out as plain bytes. */
export function mimeType(path: string): string {
  const extension = extensionOf(path)
  if (extension in IMAGE_TYPES) return IMAGE_TYPES[extension]
  if (extension === 'pdf') return 'application/pdf'
  return 'application/octet-stream'
}

/**
 * The URL the renderer loads a file through. The fixed host keeps the
 * absolute path intact in the URL's path. `version` changes after the file
 * changed on disk, so the browser fetches it again. With `rev`, main serves
 * the file as it was at that commit instead of what is on disk.
 */
export function fileUrl(path: string, version = 0, rev?: string): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  const query = new URLSearchParams()
  if (version) query.set('v', String(version))
  if (rev) query.set('rev', rev)
  const search = query.toString()
  return `${FILE_SCHEME}://local${encoded}${search ? `?${search}` : ''}`
}
