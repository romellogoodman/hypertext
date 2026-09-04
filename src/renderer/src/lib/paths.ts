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
  if (isUntitled(path)) return path.slice(UNTITLED_SCHEME.length)
  const diff = diffTarget(path)
  if (diff !== null) return `${basename(diff)} (changes)`
  const commit = commitTarget(path)
  if (commit) return commit.summary.length > 48 ? `${commit.summary.slice(0, 47)}…` : commit.summary
  return basename(path)
}

/** The Settings tab is a virtual path with no buffer behind it. */
export const SETTINGS_PATH = 'settings:'

/** A diff tab: `diff:<root-relative path>`, showing HEAD against the working copy. */
export const DIFF_SCHEME = 'diff:'

/** A commit tab: `commit:<sha>/<summary>`. The summary only labels the tab. */
export const COMMIT_SCHEME = 'commit:'

export function diffPath(relativePath: string): string {
  return `${DIFF_SCHEME}${relativePath}`
}

/** The root-relative path a diff tab shows, or null for any other path. */
export function diffTarget(path: string): string | null {
  return path.startsWith(DIFF_SCHEME) ? path.slice(DIFF_SCHEME.length) : null
}

export function commitPath(sha: string, summary: string): string {
  return `${COMMIT_SCHEME}${sha}/${summary}`
}

export function commitTarget(path: string): { sha: string; summary: string } | null {
  if (!path.startsWith(COMMIT_SCHEME)) return null
  const rest = path.slice(COMMIT_SCHEME.length)
  const slash = rest.indexOf('/')
  if (slash < 0) return { sha: rest, summary: rest.slice(0, 7) }
  return { sha: rest.slice(0, slash), summary: rest.slice(slash + 1) || rest.slice(0, 7) }
}

export function isVirtual(path: string): boolean {
  return (
    isUntitled(path) ||
    path === SETTINGS_PATH ||
    path.startsWith(DIFF_SCHEME) ||
    path.startsWith(COMMIT_SCHEME)
  )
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
