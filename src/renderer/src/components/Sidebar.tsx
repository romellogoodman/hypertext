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
}

export function Sidebar({
  root,
  entries,
  treeKey,
  activePath,
  dirty,
  onOpenFile
}: Props): React.JSX.Element {
  return (
    <aside className="sidebar">
      <div className="sidebar-drag" />
      <header className="folder-name" title={root ?? undefined}>
        {root ? basename(root) : 'hypertext'}
      </header>
      <div className="sidebar-body">
        {root && (
          <FileTree
            key={treeKey}
            entries={entries}
            activePath={activePath}
            dirty={dirty}
            onOpenFile={onOpenFile}
          />
        )}
      </div>
    </aside>
  )
}
