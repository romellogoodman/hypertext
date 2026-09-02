import type { DirEntry } from '@shared/types'
import { FileTree } from './FileTree'
import { basename } from '../lib/paths'

interface Props {
  root: string | null
  entries: DirEntry[]
  treeKey: number
  activePath: string | null
  dirty: Set<string>
  onOpenFile: (path: string) => void
  onOpenFolder: () => void
  onRefresh: () => void
}

export function Sidebar({
  root,
  entries,
  treeKey,
  activePath,
  dirty,
  onOpenFile,
  onOpenFolder,
  onRefresh
}: Props): React.JSX.Element {
  return (
    <aside className="sidebar">
      <header className="sidebar-header">
        <span className="folder-name" title={root ?? undefined}>
          {root ? basename(root) : 'hypertext'}
        </span>
        <div className="actions">
          {root && (
            <button type="button" className="icon-button" title="Refresh" onClick={onRefresh}>
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                <path
                  d="M13 8a5 5 0 1 1-1.5-3.6M13 3v2.5h-2.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            title="Open Folder… (⌘O)"
            onClick={onOpenFolder}
          >
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <path
                d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v6.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12.5z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </header>
      <div className="sidebar-body">
        {root ? (
          <FileTree
            key={treeKey}
            entries={entries}
            activePath={activePath}
            dirty={dirty}
            onOpenFile={onOpenFile}
          />
        ) : (
          <div className="sidebar-empty">
            <p>No folder open.</p>
            <button type="button" className="button" onClick={onOpenFolder}>
              Open Folder…
            </button>
          </div>
        )}
      </div>
    </aside>
  )
}
