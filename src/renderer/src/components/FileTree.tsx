import { useEffect, useRef, useState } from 'react'
import type { DirEntry } from '@shared/types'
import { badgeFor } from '../lib/fileBadges'
import { GIT_LETTER } from '../lib/git'
import { toRelative, useWorkspace } from '../lib/workspaceContext'

interface TreeProps {
  entries: DirEntry[]
  activePath: string | null
  dirty: Set<string>
  onOpenFile: (path: string) => void
  depth?: number
}

const INDENT = 12

export function FileTree({ entries, depth = 0, ...rest }: TreeProps): React.JSX.Element {
  return (
    <ul className="tree-list" role={depth === 0 ? 'tree' : 'group'}>
      {entries.map((entry) =>
        entry.isDirectory ? (
          <DirectoryNode key={entry.path} entry={entry} depth={depth} {...rest} />
        ) : (
          <FileNode key={entry.path} entry={entry} depth={depth} {...rest} />
        )
      )}
    </ul>
  )
}

interface NodeProps extends Omit<TreeProps, 'entries' | 'depth'> {
  entry: DirEntry
  depth: number
}

function DirectoryNode({ entry, depth, ...rest }: NodeProps): React.JSX.Element {
  const { root, git, dirVersions } = useWorkspace()
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<DirEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const loadedRef = useRef(false)
  const version = dirVersions.get(entry.path) ?? 0

  async function toggle(): Promise<void> {
    if (!expanded && children === null) {
      try {
        setChildren(await window.api.readDir(entry.path))
        setError(null)
        loadedRef.current = true
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }
    setExpanded((value) => !value)
  }

  // Re-read an expanded directory when the watcher says it changed, and when
  // it is expanded again after being collapsed.
  useEffect(() => {
    if (!expanded || !loadedRef.current) return
    let cancelled = false
    window.api.readDir(entry.path).then(
      (list) => {
        if (!cancelled) setChildren(list)
      },
      () => {}
    )
    return () => {
      cancelled = true
    }
  }, [version, expanded, entry.path])

  const status = git.dirStatus(toRelative(root, entry.path))
  return (
    <li role="treeitem" aria-expanded={expanded}>
      <button
        type="button"
        className={`node directory${status ? ` git-${status}` : ''}`}
        style={{ paddingLeft: depth * INDENT + 6 }}
        onClick={() => void toggle()}
        title={entry.path}
      >
        <span className="icon-slot">
          <svg
            className={`chevron${expanded ? ' open' : ''}`}
            viewBox="0 0 16 16"
            width="16"
            height="16"
            aria-hidden="true"
          >
            <path
              d="M6 4l4 4-4 4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className="name">{entry.name}</span>
      </button>
      {expanded && error && (
        <div className="node-error" style={{ paddingLeft: (depth + 1) * INDENT + 6 }}>
          {error}
        </div>
      )}
      {expanded && children && <FileTree entries={children} depth={depth + 1} {...rest} />}
    </li>
  )
}

function FileNode({ entry, depth, activePath, dirty, onOpenFile }: NodeProps): React.JSX.Element {
  const { root, git } = useWorkspace()
  const active = entry.path === activePath
  const isDirty = dirty.has(entry.path)
  const badge = badgeFor(entry.name)
  const status = git.fileStatus(toRelative(root, entry.path))
  const letter = status ? GIT_LETTER[status] : ''
  return (
    <li role="treeitem" aria-selected={active}>
      <button
        type="button"
        className={`node file${active ? ' active' : ''}${status ? ` git-${status}` : ''}`}
        style={{ paddingLeft: depth * INDENT + 6 }}
        onClick={() => onOpenFile(entry.path)}
        title={entry.path}
      >
        <span className="icon-slot">
          {badge ? (
            <span className="badge" style={{ color: badge.color }} aria-hidden="true">
              {badge.label}
            </span>
          ) : (
            <svg
              className="file-glyph"
              viewBox="0 0 16 16"
              width="16"
              height="16"
              aria-hidden="true"
            >
              <path
                d="M4 2.5h5l3 3v8H4z M9 2.5v3h3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </span>
        <span className="name">{entry.name}</span>
        <span className="node-trailing">
          {isDirty && <span className="dirty-dot" aria-label="Unsaved changes" />}
          {letter && (
            <span className="git-letter" title={status ?? undefined}>
              {letter}
            </span>
          )}
        </span>
      </button>
    </li>
  )
}
