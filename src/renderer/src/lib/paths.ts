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
