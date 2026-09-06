import { useMemo, useRef, type Ref } from 'react'
import type { DirEntry } from '@shared/types'
import type { SearchMatch } from '@shared/search'
import { Folder, GitBranch, Search } from 'react-feather'
import { FileTree } from './FileTree'
import { TreeDragSession } from '../lib/treeDrag'
import { entryRow, handleTreeKey } from '../lib/treeKeys'
import { SearchView, type ReplaceAllArgs, type SearchViewHandle } from './SearchView'

export type SidebarView = 'explorer' | 'search' | 'changes'

interface Props {
  root: string
  /** The folder is a git repository; without one the Changes view has nothing to show and its icon hides. */
  repo: boolean
  onResize: (width: number) => void
  view: SidebarView
  onViewChange: (view: SidebarView) => void
  entries: DirEntry[]
  treeKey: number
  activePath: string | null
  dirty: Set<string>
  onOpenFile: (path: string) => void
  /** A row was dropped on a folder: move it there. */
  onMovePath: (path: string, toDir: string) => void
  searchRef: Ref<SearchViewHandle>
  onOpenMatch: (relativePath: string, match: SearchMatch) => void
  onReplaceAll: (args: ReplaceAllArgs) => Promise<void>
  /** The Changes view, rendered by App, which owns its state. */
  changes: React.ReactNode
}

// Three views share the sidebar. All stay mounted so search and history
// state survive switching back to the tree.
export function Sidebar({
  root,
  repo,
  onResize,
  view,
  onViewChange,
  entries,
  treeKey,
  activePath,
  dirty,
  onOpenFile,
  onMovePath,
  searchRef,
  onOpenMatch,
  onReplaceAll,
  changes
}: Props): React.JSX.Element {
  const bodyRef = useRef<HTMLDivElement>(null)
  const drag = useMemo(() => new TreeDragSession(), [])

  function startResize(event: React.PointerEvent<HTMLDivElement>): void {
    const aside = event.currentTarget.parentElement
    if (!aside) return
    event.preventDefault()
    const startWidth = aside.getBoundingClientRect().width
    const origin = event.clientX
    document.body.classList.add('resizing-x')
    const move = (moveEvent: PointerEvent): void =>
      onResize(startWidth + (moveEvent.clientX - origin))
    const stop = (): void => {
      document.body.classList.remove('resizing-x')
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }

  return (
    <aside className="sidebar">
      <div
        className="sidebar-sash"
        role="separator"
        aria-orientation="vertical"
        onPointerDown={startResize}
      />
      <div className="sidebar-switch" role="tablist" aria-label="Sidebar view">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'explorer'}
          title="Explorer"
          onClick={() => onViewChange('explorer')}
        >
          <Folder size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'search'}
          title="Search"
          onClick={() => onViewChange('search')}
        >
          <Search size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
        {repo && (
          <button
            type="button"
            role="tab"
            aria-selected={view === 'changes'}
            title="Changes"
            onClick={() => onViewChange('changes')}
          >
            <GitBranch size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>
      <div
        ref={bodyRef}
        className="sidebar-body"
        hidden={view !== 'explorer'}
        tabIndex={0}
        onFocus={(event) => {
          // The body is the Tab stop; a row takes the focus from there.
          if (event.target === event.currentTarget) entryRow(event.currentTarget)?.focus()
        }}
        onKeyDown={(event) => {
          if (handleTreeKey(event.currentTarget, event.key)) event.preventDefault()
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          window.api.showContextMenu({ path: root, isDirectory: true, isRoot: true })
        }}
        onDragOver={(event) => {
          if (!TreeDragSession.carries(event.nativeEvent)) return
          const dir = drag.over(event.nativeEvent, event.currentTarget, root)
          event.dataTransfer.dropEffect = dir ? 'move' : 'none'
          if (dir) event.preventDefault()
        }}
        onDragLeave={(event) => drag.leave(event.nativeEvent, event.currentTarget)}
        onDrop={(event) => {
          if (!TreeDragSession.carries(event.nativeEvent)) return
          event.preventDefault()
          event.stopPropagation()
          const from = drag.source
          const dir = drag.over(event.nativeEvent, event.currentTarget, root)
          drag.end(event.currentTarget)
          if (from && dir) onMovePath(from, dir)
        }}
      >
        <FileTree
          key={treeKey}
          entries={entries}
          parentPath={root}
          activePath={activePath}
          dirty={dirty}
          onOpenFile={onOpenFile}
          onRowDragStart={(path, event) => drag.start(path, event.currentTarget, event.nativeEvent)}
          onRowDragEnd={() => {
            if (bodyRef.current) drag.end(bodyRef.current)
          }}
        />
      </div>
      <div className="sidebar-body search" hidden={view !== 'search'}>
        <SearchView
          ref={searchRef}
          root={root}
          onOpenMatch={onOpenMatch}
          onReplaceAll={onReplaceAll}
        />
      </div>
      <div className="sidebar-body changes" hidden={view !== 'changes'}>
        {changes}
      </div>
    </aside>
  )
}
