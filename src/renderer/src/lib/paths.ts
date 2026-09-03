// Path helpers for the renderer, which has no access to Node's `path`.

export function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

export function relativeTo(root: string | null, path: string): string {
  if (root && path.startsWith(root)) return path.slice(root.length).replace(/^[\\/]/, '')
  return path
}

export function dirname(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut > 0 ? path.slice(0, cut) : path
}

export function isInside(root: string | null, path: string): boolean {
  return (
    root !== null && (path === root || path.startsWith(root + '/') || path.startsWith(root + '\\'))
  )
}

export const UNTITLED_SCHEME = 'untitled:'

export function isUntitled(path: string): boolean {
  return path.startsWith(UNTITLED_SCHEME)
}

/** Tab and status labels: the file name, or the untitled buffer's name. */
export function displayName(path: string): string {
  if (path === SETTINGS_PATH) return 'Settings'
  return isUntitled(path) ? path.slice(UNTITLED_SCHEME.length) : basename(path)
}

/** The Settings tab is a virtual path with no buffer behind it. */
export const SETTINGS_PATH = 'settings:'

export function isVirtual(path: string): boolean {
  return isUntitled(path) || path === SETTINGS_PATH
}

/** Resolve a relative link against a directory the way a browser would, without touching the disk. */
export function resolveRelative(dir: string, relative: string): string {
  if (relative.startsWith('/')) return relative
  const parts = dir.split('/')
  for (const part of relative.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (parts.length > 1) parts.pop()
    } else {
      parts.push(part)
    }
  }
  return parts.join('/') || '/'
}
