import { useEffect, useRef, useState } from 'react'
import type { DirEntry } from '@shared/types'
import { ChevronRight, File } from 'react-feather'
import { badgeFor } from '../lib/fileBadges'
import { GIT_LETTER } from '../lib/git'
import { toRelative, useWorkspace } from '../lib/workspaceContext'
import { useDirVersion, useGitStatus } from '../lib/workspaceStore'

interface TreeProps {
  entries: DirEntry[]
  /** Directory these entries belong to; the root at the top level. */
  parentPath: string
  activePath: string | null
  dirty: Set<string>
  onOpenFile: (path: string) => void
  depth?: number
}

const INDENT = 12

export function FileTree({
  entries,
  parentPath,
  depth = 0,
  ...rest
}: TreeProps): React.JSX.Element {
  const { edit } = useWorkspace()
  const adding = edit && edit.kind !== 'rename' && edit.parent === parentPath ? edit : null
  return (
    <ul className="tree-list" role={depth === 0 ? 'tree' : 'group'}>
      {adding && (
        <TreeEditRow depth={depth} initialValue="" isDirectory={adding.kind === 'new-folder'} />
      )}
      {entries.map((entry) =>
        entry.isDirectory ? (
          <DirectoryNode key={entry.path} entry={entry} depth={depth} {...rest} />
        ) : (
          <FileNode
            key={entry.path}
            entry={entry}
            depth={depth}
            active={entry.path === rest.activePath}
            isDirty={rest.dirty.has(entry.path)}
            onOpenFile={rest.onOpenFile}
          />
        )
      )}
    </ul>
  )
}

interface NodeProps extends Omit<TreeProps, 'entries' | 'depth' | 'parentPath'> {
  entry: DirEntry
  depth: number
}

/** Files get booleans, so a tab switch re-renders two nodes, not the tree. */
interface FileNodeProps {
  entry: DirEntry
  depth: number
  active: boolean
  isDirty: boolean
  onOpenFile: (path: string) => void
}

function contextMenu(entry: DirEntry) {
  return (event: React.MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    window.api.showContextMenu({ path: entry.path, isDirectory: entry.isDirectory, isRoot: false })
  }
}

function DirectoryNode({ entry, depth, ...rest }: NodeProps): React.JSX.Element {
  const { root, edit } = useWorkspace()
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<DirEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const loadedRef = useRef(false)
  const version = useDirVersion(entry.path)
  const addingHere = edit !== null && edit.kind !== 'rename' && edit.parent === entry.path
  const renaming = edit !== null && edit.kind === 'rename' && edit.path === entry.path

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

  // "New File" on a collapsed folder opens it so the input row has a home.
  useEffect(() => {
    if (!addingHere || expanded) return
    let cancelled = false
    window.api.readDir(entry.path).then(
      (list) => {
        if (cancelled) return
        setChildren(list)
        loadedRef.current = true
        setExpanded(true)
      },
      () => {}
    )
    return () => {
      cancelled = true
    }
  }, [addingHere, expanded, entry.path])

  const status = useGitStatus(toRelative(root, entry.path), true)
  if (renaming) return <TreeEditRow depth={depth} initialValue={entry.name} isDirectory />
  return (
    <li role="treeitem" aria-expanded={expanded}>
      <button
        type="button"
        className={`node directory${status ? ` git-${status}` : ''}`}
        style={{ paddingLeft: depth * INDENT + 6 }}
        onClick={() => void toggle()}
        onContextMenu={contextMenu(entry)}
        title={entry.path}
      >
        <span className="icon-slot">
          <ChevronRight
            className={`chevron${expanded ? ' open' : ''}`}
            size={16}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </span>
        <span className="name">{entry.name}</span>
      </button>
      {expanded && error && (
        <div className="node-error" style={{ paddingLeft: (depth + 1) * INDENT + 6 }}>
          {error}
        </div>
      )}
      {expanded && children && (
        <FileTree entries={children} parentPath={entry.path} depth={depth + 1} {...rest} />
      )}
    </li>
  )
}

function FileNode({ entry, depth, active, isDirty, onOpenFile }: FileNodeProps): React.JSX.Element {
  const { root, edit } = useWorkspace()
  const badge = badgeFor(entry.name)
  const status = useGitStatus(toRelative(root, entry.path), false)
  const letter = status ? GIT_LETTER[status] : ''
  if (edit?.kind === 'rename' && edit.path === entry.path) {
    return <TreeEditRow depth={depth} initialValue={entry.name} isDirectory={false} />
  }
  return (
    <li role="treeitem" aria-selected={active}>
      <button
        type="button"
        className={`node file${active ? ' active' : ''}${status ? ` git-${status}` : ''}`}
        style={{ paddingLeft: depth * INDENT + 6 }}
        onClick={() => onOpenFile(entry.path)}
        onContextMenu={contextMenu(entry)}
        title={entry.path}
      >
        <span className="icon-slot">
          {badge ? (
            <span className="badge" style={{ color: badge.color }} aria-hidden="true">
              {badge.label}
            </span>
          ) : (
            <File className="file-glyph" size={14} strokeWidth={1.5} aria-hidden="true" />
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

// The inline input for New File, New Folder, and Rename. Enter submits, Esc
// cancels, and leaving the field submits if the name changed.
function TreeEditRow({
  depth,
  initialValue,
  isDirectory
}: {
  depth: number
  initialValue: string
  isDirectory: boolean
}): React.JSX.Element {
  const { editError, onEditSubmit, onEditCancel } = useWorkspace()
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(initialValue)
  const badge = isDirectory ? null : badgeFor(value || 'x.txt')

  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    // Select the stem so typing replaces the name but keeps the extension.
    const dot = initialValue.startsWith('.') ? -1 : initialValue.lastIndexOf('.')
    input.setSelectionRange(0, dot > 0 ? dot : initialValue.length)
  }, [initialValue])

  function submit(): void {
    const name = value.trim()
    if (!name || name === initialValue) onEditCancel()
    else onEditSubmit(name)
  }

  return (
    <li className="tree-edit" role="treeitem">
      <div className="node editing" style={{ paddingLeft: depth * INDENT + 6 }}>
        <span className="icon-slot">
          {isDirectory ? (
            <ChevronRight className="chevron" size={16} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            badge && (
              <span className="badge" style={{ color: badge.color }} aria-hidden="true">
                {badge.label}
              </span>
            )
          )}
        </span>
        <input
          ref={inputRef}
          className={`tree-input${editError ? ' invalid' : ''}`}
          value={value}
          spellCheck={false}
          autoComplete="off"
          aria-label={isDirectory ? 'Folder name' : 'File name'}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              submit()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              onEditCancel()
            }
          }}
          onBlur={submit}
        />
      </div>
      {editError && (
        <div className="node-error" style={{ paddingLeft: (depth + 1) * INDENT + 6 }}>
          {editError}
        </div>
      )}
    </li>
  )
}
