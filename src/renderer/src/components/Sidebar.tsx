import type { DirEntry } from '@shared/types'
import { FileTree } from './FileTree'

interface Props {
  entries: DirEntry[]
  treeKey: number
  activePath: string | null
  dirty: Set<string>
  onOpenFile: (path: string) => void
}

export function Sidebar({
  entries,
  treeKey,
  activePath,
  dirty,
  onOpenFile
}: Props): React.JSX.Element {
  return (
    <aside className="sidebar">
      <div className="sidebar-body">
        <FileTree
          key={treeKey}
          entries={entries}
          activePath={activePath}
          dirty={dirty}
          onOpenFile={onOpenFile}
        />
      </div>
    </aside>
  )
}
