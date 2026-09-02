import type { Ref } from 'react'
import type { DirEntry } from '@shared/types'
import type { SearchMatch } from '@shared/search'
import { FileTree } from './FileTree'
import { SearchView, type ReplaceAllArgs, type SearchViewHandle } from './SearchView'

export type SidebarView = 'explorer' | 'search'

interface Props {
  root: string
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
  return (
    <aside className="sidebar">
      <div className="sidebar-switch" role="tablist" aria-label="Sidebar view">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'explorer'}
          title="Explorer"
          onClick={() => onViewChange('explorer')}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path
              d="M3 3.5h4l1.5 1.5H13v8H3z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'search'}
          title="Search"
          onClick={() => onViewChange('search')}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path
              d="M10.5 10.5L14 14M6.5 11.5a5 5 0 1 1 0-10 5 5 0 0 1 0 10z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
            />
          </svg>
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
