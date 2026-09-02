// Path helpers for the renderer, which has no access to Node's `path`.

export function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

export function relativeTo(root: string | null, path: string): string {
  if (root && path.startsWith(root)) return path.slice(root.length).replace(/^[\\/]/, '')
  return path
}
