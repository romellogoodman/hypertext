import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, X } from 'react-feather'
import { displayName } from '../lib/paths'

export interface TabDrag {
  path: string
  groupId: string
}

interface Props {
  groupId: string
  paths: string[]
  activePath: string | null
  dirty: Set<string>
  conflicts: Set<string>
  /** The tab being dragged anywhere in the app, if any. */
  dragging: TabDrag | null
  onSelect: (path: string) => void
  onClose: (path: string) => void
  onDragStart: (drag: TabDrag) => void
  onDragEnd: () => void
  /** A dragged tab was dropped on this strip at `index`. */
  onDropTab: (index: number) => void
}

function parentName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.length > 1 ? parts[parts.length - 2] : ''
}

export function Tabs({
  groupId,
  paths,
  activePath,
  dirty,
  conflicts,
  dragging,
  onSelect,
  onClose,
  onDragStart,
  onDragEnd,
  onDropTab
}: Props): React.JSX.Element | null {
  const activeRef = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const [drop, setDrop] = useState<{ index: number; left: number } | null>(null)

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activePath])

  if (paths.length === 0 && !dragging) return null

  // Two open files with the same name get their parent folder as a hint.
  const nameCounts = new Map<string, number>()
  for (const path of paths) {
    const name = displayName(path)
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
  }

  // Insertion index from the pointer's x against each tab's midpoint, plus
  // where to draw the indicator. Only ever called from drag handlers.
  function dropAt(clientX: number): { index: number; left: number } {
    const strip = stripRef.current
    if (!strip) return { index: 0, left: 0 }
    const tabs = [...strip.querySelectorAll<HTMLElement>('.tab')]
    const stripRect = strip.getBoundingClientRect()
    let index = 0
    for (const tab of tabs) {
      const rect = tab.getBoundingClientRect()
      if (clientX > rect.left + rect.width / 2) index++
    }
    const edge =
      index >= tabs.length
        ? (tabs[tabs.length - 1]?.getBoundingClientRect().right ?? stripRect.left)
        : tabs[index].getBoundingClientRect().left
    return { index, left: edge - stripRect.left + strip.scrollLeft }
  }

  return (
    <div
      className="tabs"
      role="tablist"
      ref={stripRef}
      onDragOver={(event) => {
        if (!dragging) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setDrop(dropAt(event.clientX))
      }}
      onDragLeave={(event) => {
        if (!stripRef.current?.contains(event.relatedTarget as Node | null)) setDrop(null)
      }}
      onDrop={(event) => {
        if (!dragging) return
        event.preventDefault()
        const { index } = dropAt(event.clientX)
        setDrop(null)
        onDropTab(index)
      }}
    >
      {paths.map((path) => {
        const name = displayName(path)
        const active = path === activePath
        const isDirty = dirty.has(path)
        const conflict = conflicts.has(path)
        const isDragged = dragging?.path === path && dragging.groupId === groupId
        const className = [
          'tab',
          active && 'active',
          isDirty && 'dirty',
          conflict && 'conflict',
          isDragged && 'dragging'
        ]
          .filter(Boolean)
          .join(' ')
        return (
          <div
            key={path}
            ref={active ? activeRef : undefined}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            className={className}
            title={conflict ? `${path}\nChanged on disk since you opened it` : path}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData(
                'application/x-hypertext-tab',
                JSON.stringify({ path, groupId })
              )
              onDragStart({ path, groupId })
            }}
            onDragEnd={onDragEnd}
            onClick={() => onSelect(path)}
            onContextMenu={(event) => {
              event.preventDefault()
              window.api.showTabMenu({ path, groupId })
            }}
            onAuxClick={(event) => {
              if (event.button === 1) onClose(path)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') onSelect(path)
            }}
          >
            <span className="tab-name">{name}</span>
            {(nameCounts.get(name) ?? 0) > 1 && (
              <span className="tab-hint">{parentName(path)}</span>
            )}
            {conflict && (
              <AlertTriangle
                className="tab-warning"
                size={14}
                strokeWidth={2}
                aria-label="Changed on disk"
              />
            )}
            <button
              type="button"
              className="tab-close"
              aria-label={`Close ${name}`}
              tabIndex={-1}
              onClick={(event) => {
                event.stopPropagation()
                onClose(path)
              }}
            >
              <span className="dot" aria-hidden="true" />
              <X className="x" size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        )
      })}
      {drop && <span className="tab-insert" style={{ left: drop.left }} />}
    </div>
  )
}
