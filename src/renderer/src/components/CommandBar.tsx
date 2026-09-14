import { useEffect, useMemo, useRef, useState } from 'react'
import fuzzysort from 'fuzzysort'
import { Check, Folder, GitBranch, Plus, Search } from 'react-feather'
import type { GitBranch as Branch, RecentFolder } from '@shared/types'
import { relativeTime } from '../lib/relativeTime'
import { basename, dirname } from '../lib/paths'
import { badgeFor } from '../lib/fileBadges'
import { Keys } from './Keys'

export interface PaletteCommand {
  id: string
  label: string
  accelerator?: string
  run: () => void
}

interface Props {
  root: string | null
  /** Non-null while the bar is open; the query it opened with. */
  session: { id: number; query: string } | null
  /** Root-relative file paths from the workspace index. */
  files: string[]
  /** Root-relative paths of recently opened files, most recent first. */
  recent: string[]
  /** Other folders opened recently, newest first, for the `~` picker. */
  folders: RecentFolder[]
  /** Branches for the `@` picker, current first; null while they load. */
  branches: Branch[] | null
  commands: PaletteCommand[]
  onOpen: () => void
  onClose: () => void
  onOpenFile: (relativePath: string) => void
  /** With `newWindow`, the folder gets a window of its own (Cmd held on the pick). */
  onOpenFolder: (path: string, newWindow: boolean) => void
  onGotoLine: (line: number) => void
  onCheckout: (branch: string) => void
  onCreateBranch: (name: string) => void
}

type Item =
  | { kind: 'file'; path: string; parts: React.ReactNode }
  | { kind: 'folder'; folder: RecentFolder; parts: React.ReactNode }
  | { kind: 'branch'; branch: Branch; parts: React.ReactNode }
  | { kind: 'new-branch'; name: string }
  | { kind: 'command'; command: PaletteCommand; parts: React.ReactNode }
  | { kind: 'line'; line: number }
  | { kind: 'empty'; message: string }

const LIMIT = 12

function highlight<
  T extends { highlight: (cb: (m: string, i: number) => React.ReactNode) => React.ReactNode[] }
>(result: T): React.ReactNode {
  return result.highlight((match, index) => <mark key={index}>{match}</mark>)
}

// The search bar in the title strip. Idle, it is an empty input whose
// placeholder is the folder name; touching it opens the dropdown. Five
// modes by prefix: nothing for files, ":" for a line number, ">" for
// commands, "~" for recent folders, "@" for branches.
export function CommandBar(props: Props): React.JSX.Element {
  const { root, session, onOpen } = props
  if (!session) {
    return (
      <div className="command-bar idle">
        <Search className="command-icon" size={12} aria-hidden="true" />
        <input
          className="title-search"
          type="text"
          readOnly
          value=""
          placeholder={root ? basename(root) : 'hypertext'}
          title={root ?? undefined}
          aria-label="Search files, or open a command"
          onMouseDown={(event) => {
            event.preventDefault()
            onOpen()
          }}
          onFocus={onOpen}
        />
      </div>
    )
  }
  return <OpenBar key={session.id} {...props} initialQuery={session.query} />
}

function OpenBar({
  root,
  files,
  recent,
  folders,
  branches,
  commands,
  onClose,
  onOpenFile,
  onOpenFolder,
  onGotoLine,
  onCheckout,
  onCreateBranch,
  initialQuery
}: Props & { initialQuery: string }): React.JSX.Element {
  const [query, setQuery] = useState(initialQuery)
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const items = useMemo<Item[]>(() => {
    if (query.startsWith('>')) {
      const text = query.slice(1).trim()
      if (!text)
        return commands.map((command) => ({ kind: 'command', command, parts: command.label }))
      const results = fuzzysort.go(text, commands, { key: 'label', limit: 40 })
      if (results.length === 0) return [{ kind: 'empty', message: 'No matching commands' }]
      return results.map((result) => ({
        kind: 'command',
        command: result.obj,
        parts: highlight(result)
      }))
    }
    if (query.startsWith(':')) {
      const line = Number.parseInt(query.slice(1).trim(), 10)
      if (!Number.isFinite(line) || line < 1)
        return [{ kind: 'empty', message: 'Type a line number' }]
      return [{ kind: 'line', line }]
    }
    if (query.startsWith('~')) {
      const text = query.slice(1).trim()
      if (folders.length === 0) return [{ kind: 'empty', message: 'No other recent folders' }]
      if (!text) return folders.map((folder) => ({ kind: 'folder', folder, parts: folder.display }))
      const results = fuzzysort.go(text, folders, { key: 'display', limit: LIMIT })
      if (results.length === 0) return [{ kind: 'empty', message: 'No matching folders' }]
      return results.map((result) => ({
        kind: 'folder',
        folder: result.obj,
        parts: highlight(result)
      }))
    }
    if (query.startsWith('@')) {
      const text = query.slice(1).trim()
      if (branches === null) return [{ kind: 'empty', message: 'Loading branches…' }]
      if (branches.length === 0 && !text)
        return [{ kind: 'empty', message: 'No branches yet. Type a name to create one.' }]
      const items: Item[] = []
      if (!text) {
        items.push(
          ...branches.map((branch): Item => ({ kind: 'branch', branch, parts: branch.name }))
        )
      } else {
        const results = fuzzysort.go(text, branches, { key: 'name', limit: LIMIT })
        items.push(
          ...results.map((result): Item => ({
            kind: 'branch',
            branch: result.obj,
            parts: highlight(result)
          }))
        )
        // Typing a name no branch has offers to create it, like GitHub Desktop.
        if (!branches.some((branch) => branch.name === text) && !/[\s~^:?*[\\]/.test(text))
          items.push({ kind: 'new-branch', name: text })
      }
      return items.length ? items : [{ kind: 'empty', message: 'No matching branches' }]
    }
    const text = query.trim()
    if (!text) {
      if (recent.length === 0 && files.length === 0)
        return [{ kind: 'empty', message: 'No files in this folder' }]
      const list = recent.length ? recent : files
      return list.slice(0, LIMIT).map((path) => ({ kind: 'file', path, parts: path }))
    }
    const results = fuzzysort.go(text, files, { limit: LIMIT })
    if (results.length === 0) return [{ kind: 'empty', message: 'No matching files' }]
    return results.map((result) => ({
      kind: 'file',
      path: result.target,
      parts: highlight(result)
    }))
  }, [query, files, recent, folders, branches, commands])

  useEffect(() => {
    listRef.current?.children[selected]?.scrollIntoView({ block: 'nearest' })
  }, [selected, items])

  function choose(item: Item, modifier = false): void {
    if (item.kind === 'file') onOpenFile(item.path)
    else if (item.kind === 'folder') onOpenFolder(item.folder.path, modifier)
    else if (item.kind === 'branch') {
      if (!item.branch.current) onCheckout(item.branch.name)
    } else if (item.kind === 'new-branch') onCreateBranch(item.name)
    else if (item.kind === 'command') item.command.run()
    else if (item.kind === 'line') onGotoLine(item.line)
    else return
    onClose()
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setSelected((index) => (index + delta + items.length) % Math.max(items.length, 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const item = items[selected]
      if (item) choose(item, event.metaKey || event.ctrlKey)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  const placeholder = query.startsWith('>')
    ? 'Run a command'
    : query.startsWith(':')
      ? 'Go to line'
      : query.startsWith('~')
        ? 'Switch to a recent folder'
        : query.startsWith('@')
          ? 'Switch to a branch, or type a new name'
          : `Search files in ${root ? basename(root) : 'this folder'}  (: line, > commands, ~ folders, @ branches)`

  return (
    <div className="command-bar">
      <Search className="command-icon" size={12} aria-hidden="true" />
      <input
        ref={inputRef}
        className="command-input"
        type="text"
        value={query}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-label="Command bar"
        onChange={(event) => {
          setQuery(event.target.value)
          setSelected(0)
        }}
        onKeyDown={onKeyDown}
        onBlur={onClose}
      />
      <ul className="command-results" ref={listRef} role="listbox">
        {items.map((item, index) => {
          const isSelected = index === selected
          const common = {
            role: 'option',
            'aria-selected': isSelected,
            className: `command-result${isSelected ? ' selected' : ''}`,
            onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
            onMouseEnter: () => setSelected(index),
            onClick: (event: React.MouseEvent) => choose(item, event.metaKey || event.ctrlKey)
          }
          if (item.kind === 'file') {
            const badge = badgeFor(basename(item.path))
            const dir = item.path.includes('/')
              ? item.path.slice(0, item.path.lastIndexOf('/'))
              : ''
            return (
              <li key={`f:${item.path}`} {...common}>
                <span className="icon-slot">
                  {badge && (
                    <span className="badge" style={{ color: badge.color }} aria-hidden="true">
                      {badge.label}
                    </span>
                  )}
                </span>
                <span className="result-label">
                  <span className="result-name">{basename(item.path)}</span>
                  {dir && <span className="result-dir">{dir}</span>}
                </span>
                <span className="result-parts">{item.parts}</span>
              </li>
            )
          }
          if (item.kind === 'folder') {
            return (
              <li key={`d:${item.folder.path}`} {...common}>
                <span className="icon-slot">
                  <Folder className="folder-icon" size={13} aria-hidden="true" />
                </span>
                <span className="result-label">
                  <span className="result-name">{basename(item.folder.path)}</span>
                  <span className="result-dir">{dirname(item.folder.display)}</span>
                </span>
                <span className="result-parts">{item.parts}</span>
              </li>
            )
          }
          if (item.kind === 'branch') {
            const { branch } = item
            return (
              <li key={`b:${branch.remote ? 'r:' : ''}${branch.name}`} {...common}>
                <span className="icon-slot">
                  {branch.current ? (
                    <Check className="branch-current" size={13} aria-label="Current branch" />
                  ) : (
                    <GitBranch className="folder-icon" size={13} aria-hidden="true" />
                  )}
                </span>
                <span className="result-label">
                  <span className="result-name">{item.parts}</span>
                  <span className="result-dir">
                    {branch.remote ? 'on the remote' : branch.date ? relativeTime(branch.date) : ''}
                  </span>
                </span>
                {branch.upstream && <span className="result-parts">{branch.upstream}</span>}
              </li>
            )
          }
          if (item.kind === 'new-branch') {
            return (
              <li key="new-branch" {...common}>
                <span className="icon-slot">
                  <Plus className="folder-icon" size={13} aria-hidden="true" />
                </span>
                <span className="result-label">
                  <span className="result-name">Create branch {item.name}</span>
                  <span className="result-dir">from the current branch</span>
                </span>
                <Keys accelerator="Enter" />
              </li>
            )
          }
          if (item.kind === 'command') {
            return (
              <li key={`c:${item.command.id}`} {...common}>
                <span className="result-label">{item.parts}</span>
                {item.command.accelerator && <Keys accelerator={item.command.accelerator} />}
              </li>
            )
          }
          if (item.kind === 'line') {
            return (
              <li key="line" {...common}>
                <span className="result-label">Go to line {item.line}</span>
                <Keys accelerator="Enter" />
              </li>
            )
          }
          return (
            <li key="empty" className="command-result muted">
              {item.message}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
