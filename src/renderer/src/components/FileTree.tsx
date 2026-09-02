import { useState } from 'react'
import type { DirEntry } from '@shared/types'
import { badgeFor } from '../lib/fileBadges'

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
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<DirEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function toggle(): Promise<void> {
    if (!expanded && children === null) {
      try {
        setChildren(await window.api.readDir(entry.path))
        setError(null)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }
    setExpanded((value) => !value)
  }

  return (
    <li role="treeitem" aria-expanded={expanded}>
      <button
        type="button"
        className="node directory"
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
  const active = entry.path === activePath
  const isDirty = dirty.has(entry.path)
  const badge = badgeFor(entry.name)
  return (
    <li role="treeitem" aria-selected={active}>
      <button
        type="button"
        className={`node file${active ? ' active' : ''}`}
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
        {isDirty && <span className="dirty-dot" aria-label="Unsaved changes" />}
      </button>
    </li>
  )
}
