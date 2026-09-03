// Adapted from @pierre/trees (The Pierre Computer Company, Apache 2.0):
// packages/trees/src/components/OverflowText.tsx, `splitExtension`. See
// agent_docs/borrowed.md and THIRD_PARTY_NOTICES.md.

const MAX_EXTENSION = 10

/**
 * Split a file name into the part that may be cut short and the part that
 * must stay visible, so a long name shortens to `very-long-na….tsx` instead
 * of losing its extension. Dotfiles and names whose "extension" is
 * implausibly long (`archive.2024-backup`) are not split.
 */
export function splitName(name: string): [string, string] {
  if (name.length < 4) return [name, '']
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return [name, '']
  const extensionLength = name.length - dot - 1
  if (extensionLength === 0 || extensionLength > MAX_EXTENSION) return [name, '']
  return [name.slice(0, dot), name.slice(dot)]
}
