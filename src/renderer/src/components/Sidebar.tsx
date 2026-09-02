import type { Ref } from 'react'
import type { DirEntry } from '@shared/types'
import type { SearchMatch } from '@shared/search'
import { Folder, Search } from 'react-feather'
import { FileTree } from './FileTree'
import { SearchView, type ReplaceAllArgs, type SearchViewHandle } from './SearchView'

export type SidebarView = 'explorer' | 'search'

interface Props {
  root: string
  onResize: (width: number) => void
  view: SidebarView
  onViewChange: (view: SidebarView) => void
  entries: DirEntry[]
  treeKey: number
  activePath: string | null
  dirty: Set<string>
  onOpenFile: (path: string) => void
  searchRef: Ref<SearchViewHandle>
  onOpenMatch: (relativePath: string, match: SearchMatch) => void
  onReplaceAll: (args: ReplaceAllArgs) => Promise<void>
}

// Two views share the sidebar. Both stay mounted so search state survives
// switching back to the tree.
export function Sidebar({
  root,
  onResize,
  view,
  onViewChange,
  entries,
  treeKey,
  activePath,
  dirty,
  onOpenFile,
  searchRef,
  onOpenMatch,
  onReplaceAll
}: Props): React.JSX.Element {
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
      </div>
      <div
        className="sidebar-body"
        hidden={view !== 'explorer'}
        onContextMenu={(event) => {
          event.preventDefault()
          window.api.showContextMenu({ path: root, isDirectory: true, isRoot: true })
        }}
      >
        <FileTree
          key={treeKey}
          entries={entries}
          parentPath={root}
          activePath={activePath}
          dirty={dirty}
          onOpenFile={onOpenFile}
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
    </aside>
  )
}
