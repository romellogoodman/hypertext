import type { DirEntry } from '@shared/types'
import { FileTree } from './FileTree'

interface Props {
  root: string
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
      <div
        className="sidebar-body"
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
    </aside>
  )
}
