import { Fragment, useEffect, useRef, useState } from 'react'
import type { DirEntry } from '@shared/types'
import { ChevronRight, File } from 'react-feather'
import { badgeFor } from '../lib/fileBadges'
import { GIT_LETTER, GIT_TITLE } from '../lib/git'
import { splitName } from '../lib/treeNames'
import { toRelative, useWorkspace } from '../lib/workspaceContext'
import { useDirGitStatus, useDirVersions, useFileGitStatus } from '../lib/workspaceStore'

interface TreeProps {
  entries: DirEntry[]
  /** Directory these entries belong to; the root at the top level. */
  parentPath: string
  activePath: string | null
  dirty: Set<string>
  onOpenFile: (path: string) => void
  onRowDragStart: (path: string, event: React.DragEvent<HTMLElement>) => void
  onRowDragEnd: () => void
  depth?: number
}

const INDENT = 12
/** How many single-child folders one row may fold into `a / b / c`. */
const MAX_CHAIN = 6

// Rows carry data attributes (`data-path`, `data-dir`, `data-expanded`,
// `data-parent`) so the keyboard and drag handlers on the sidebar body can
// resolve a target with `closest()` instead of callbacks threaded through
// every level. All rows are tabIndex -1: the body is the one Tab stop and
// hands focus to a row (see lib/treeKeys.ts).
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
          <DirectoryNode
            key={entry.path}
            entry={entry}
            depth={depth}
            parentPath={parentPath}
            {...rest}
          />
        ) : (
          <FileNode
            key={entry.path}
            entry={entry}
            depth={depth}
            parentPath={parentPath}
            active={entry.path === rest.activePath}
            isDirty={rest.dirty.has(entry.path)}
            onOpenFile={rest.onOpenFile}
            onRowDragStart={rest.onRowDragStart}
            onRowDragEnd={rest.onRowDragEnd}
          />
        )
      )}
    </ul>
  )
}

interface NodeProps extends Omit<TreeProps, 'entries' | 'depth'> {
  entry: DirEntry
  depth: number
}

/** Files get booleans, so a tab switch re-renders two nodes, not the tree. */
interface FileNodeProps {
  entry: DirEntry
  depth: number
  parentPath: string
  active: boolean
  isDirty: boolean
  onOpenFile: (path: string) => void
  onRowDragStart: (path: string, event: React.DragEvent<HTMLElement>) => void
  onRowDragEnd: () => void
}

function rowStyle(depth: number): React.CSSProperties {
  return { paddingLeft: depth * INDENT + 6, '--depth': depth } as React.CSSProperties
}

function contextMenu(entry: DirEntry) {
  return (event: React.MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    window.api.showContextMenu({ path: entry.path, isDirectory: entry.isDirectory, isRoot: false })
  }
}

/** Read a directory, folding a chain of single-child folders into it. */
async function readChain(path: string): Promise<{ chain: DirEntry[]; children: DirEntry[] }> {
  const chain: DirEntry[] = []
  let children = await window.api.readDir(path)
  while (chain.length < MAX_CHAIN && children.length === 1 && children[0].isDirectory) {
    chain.push(children[0])
    children = await window.api.readDir(children[0].path)
  }
  return { chain, children }
}

function DirectoryNode({ entry, depth, parentPath, ...rest }: NodeProps): React.JSX.Element {
  const { root, edit, revealPath, revealFocus } = useWorkspace()
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<DirEntry[] | null>(null)
  const [chain, setChain] = useState<DirEntry[]>([])
  const [error, setError] = useState<string | null>(null)
  const revealedRef = useRef<string | null>(null)
  const version = useDirVersions(entry.path, chain)
  const addingHere = edit !== null && edit.kind !== 'rename' && edit.parent === entry.path
  const renaming = edit !== null && edit.kind === 'rename' && edit.path === entry.path
  const terminal = chain[chain.length - 1] ?? entry

  // Read once when the row appears, so a single-child chain shows folded
  // (`src / main / java`) right away and the first expand is instant, then
  // again whenever the watcher reports a change in this folder or one folded
  // into it.
  useEffect(() => {
    let cancelled = false
    readChain(entry.path).then(
      (result) => {
        if (cancelled) return
        setChildren(result.children)
        setChain(result.chain)
        setError(null)
      },
      (err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      }
    )
    return () => {
      cancelled = true
    }
  }, [version, entry.path])

  // "New File" on a collapsed folder opens it so the input row has a home,
  // and a newly active file (or Reveal in Sidebar) opens the folders above
  // it. Each reveal is handled once, so collapsing afterwards sticks.
  const revealKey = revealPath ? `${revealFocus?.tick ?? 0}:${revealPath}` : null
  useEffect(() => {
    const wanted =
      addingHere ||
      (revealKey !== null &&
        revealedRef.current !== revealKey &&
        revealPath !== null &&
        revealPath.startsWith(`${terminal.path}/`))
    if (revealKey !== null && revealPath !== null && revealPath.startsWith(`${terminal.path}/`)) {
      revealedRef.current = revealKey
    }
    if (!wanted) return
    let cancelled = false
    // Not synchronous: the lint forbids setState straight from an effect.
    void Promise.resolve().then(() => {
      if (!cancelled) setExpanded(true)
    })
    return () => {
      cancelled = true
    }
  }, [addingHere, revealKey, revealPath, terminal.path])

  const status = useDirGitStatus(toRelative(root, entry.path))
  if (renaming) return <TreeEditRow depth={depth} initialValue={entry.name} isDirectory />
  const contains = status !== null && status.startsWith('contains:')
  const statusClass = status ? ` git-${status.replace(':', '-')}` : ''
  const segments = [entry, ...chain]
  return (
    <li role="treeitem" aria-expanded={expanded} aria-level={depth + 1}>
      <button
        type="button"
        className={`node directory${statusClass}`}
        style={rowStyle(depth)}
        data-path={terminal.path}
        data-dir="true"
        data-expanded={expanded}
        data-parent={parentPath}
        tabIndex={-1}
        draggable
        onDragStart={(event) => rest.onRowDragStart(entry.path, event)}
        onDragEnd={rest.onRowDragEnd}
        onClick={() => setExpanded((value) => !value)}
        onContextMenu={contextMenu(entry)}
        title={terminal.path}
      >
        <span className="icon-slot">
          <ChevronRight
            className={`chevron${expanded ? ' open' : ''}`}
            size={16}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </span>
        <span className="name">
          {segments.map((segment, index) => (
            <Fragment key={segment.path}>
              {index > 0 && (
                <span className="sep" aria-hidden="true">
                  /
                </span>
              )}
              <span
                className="stem"
                data-path={segment.path}
                data-dir="true"
                data-expanded={expanded}
              >
                {segment.name}
              </span>
            </Fragment>
          ))}
        </span>
        {contains && (
          <span className="node-trailing">
            <span className="git-dot" title="Contains changes" />
          </span>
        )}
      </button>
      {expanded && error && (
        <div className="node-error" style={{ paddingLeft: (depth + 1) * INDENT + 6 }}>
          {error}
        </div>
      )}
      {expanded && children && (
        <FileTree entries={children} parentPath={terminal.path} depth={depth + 1} {...rest} />
      )}
    </li>
  )
}

function FileNode({
  entry,
  depth,
  parentPath,
  active,
  isDirty,
  onOpenFile,
  onRowDragStart,
  onRowDragEnd
}: FileNodeProps): React.JSX.Element {
  const { root, edit, revealFocus } = useWorkspace()
  const rowRef = useRef<HTMLButtonElement>(null)
  const focusedTickRef = useRef(0)
  const badge = badgeFor(entry.name)
  const status = useFileGitStatus(toRelative(root, entry.path))
  const letter = status ? GIT_LETTER[status] : ''
  const [stem, ext] = splitName(entry.name)

  // Keep the active file in view; Reveal in Sidebar also focuses it.
  useEffect(() => {
    if (active) rowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [active])
  useEffect(() => {
    if (!revealFocus || revealFocus.path !== entry.path) return
    if (focusedTickRef.current === revealFocus.tick) return
    focusedTickRef.current = revealFocus.tick
    rowRef.current?.focus()
  }, [revealFocus, entry.path])

  if (edit?.kind === 'rename' && edit.path === entry.path) {
    return <TreeEditRow depth={depth} initialValue={entry.name} isDirectory={false} />
  }
  return (
    <li role="treeitem" aria-selected={active} aria-level={depth + 1}>
      <button
        ref={rowRef}
        type="button"
        className={`node file${active ? ' active' : ''}${status ? ` git-${status}` : ''}`}
        style={rowStyle(depth)}
        data-path={entry.path}
        data-dir="false"
        data-parent={parentPath}
        tabIndex={-1}
        draggable
        onDragStart={(event) => onRowDragStart(entry.path, event)}
        onDragEnd={onRowDragEnd}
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
        <span
          className="name"
          style={{ '--ext-reserve': `${ext.length}ch` } as React.CSSProperties}
        >
          <span className="stem">{stem}</span>
          {ext && <span className="ext">{ext}</span>}
        </span>
        <span className="node-trailing">
          {isDirty && <span className="dirty-dot" aria-label="Unsaved changes" />}
          {letter && (
            <span className="git-letter" title={status ? GIT_TITLE[status] : undefined}>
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
      <div className="node editing" style={rowStyle(depth)}>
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
