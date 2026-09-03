import { useCallback, useState } from 'react'
import * as monaco from 'monaco-editor'
import type { Group, Side } from '../lib/layout'
import { Tabs, type TabDrag } from './Tabs'
import { EditorPane } from './EditorPane'
import type { Settings } from '@shared/settings'
import { SETTINGS_PATH } from '../lib/paths'

export type DropZone = Side | 'center'

interface Props {
  group: Group
  active: boolean
  /** More than one group on screen: inactive ones render dimmer. */
  multiple: boolean
  model: monaco.editor.ITextModel | null
  settings: Settings
  /** Rendered instead of the editor when the Settings tab is active. */
  settingsView: React.ReactNode
  dirty: Set<string>
  conflicts: Set<string>
  dragging: TabDrag | null
  onActivate: () => void
  onSelect: (path: string) => void
  onClose: (path: string) => void
  onEditorReady: (groupId: string, editor: monaco.editor.IStandaloneCodeEditor | null) => void
  onDragStart: (drag: TabDrag) => void
  onDragEnd: () => void
  onDropTab: (index: number) => void
  onDropZone: (zone: DropZone) => void
}

const EDGE = 0.25

/** Which part of the group the pointer is over: an edge band or the middle. */
function zoneAt(event: React.DragEvent<HTMLDivElement>): DropZone {
  const rect = event.currentTarget.getBoundingClientRect()
  const x = (event.clientX - rect.left) / rect.width
  const y = (event.clientY - rect.top) / rect.height
  const candidates: Array<[DropZone, number]> = [
    ['left', x],
    ['right', 1 - x],
    ['top', y],
    ['bottom', 1 - y]
  ]
  const [zone, distance] = candidates.reduce((best, next) => (next[1] < best[1] ? next : best))
  return distance < EDGE ? zone : 'center'
}

// One editor group: its own tab strip and its own Monaco instance. Clicking
// or focusing anywhere inside makes it the active group. While a tab is
// being dragged, an overlay over the editor shows where a drop would land.
export function EditorGroup({
  group,
  active,
  multiple,
  model,
  settings,
  settingsView,
  dirty,
  conflicts,
  dragging,
  onActivate,
  onSelect,
  onClose,
  onEditorReady,
  onDragStart,
  onDragEnd,
  onDropTab,
  onDropZone
}: Props): React.JSX.Element {
  const [zone, setZone] = useState<DropZone | null>(null)
  const handleReady = useCallback(
    (editor: monaco.editor.IStandaloneCodeEditor | null) => onEditorReady(group.id, editor),
    [group.id, onEditorReady]
  )
  const className = ['editor-group', active && 'active', multiple && 'multiple']
    .filter(Boolean)
    .join(' ')
  return (
    <section
      className={className}
      data-group={group.id}
      onMouseDownCapture={onActivate}
      onFocusCapture={onActivate}
    >
      <Tabs
        groupId={group.id}
        paths={group.paths}
        activePath={group.active}
        dirty={dirty}
        conflicts={conflicts}
        dragging={dragging}
        onSelect={onSelect}
        onClose={onClose}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDropTab={onDropTab}
      />
      {group.active === SETTINGS_PATH && settingsView}
      <EditorPane
        model={model}
        settings={settings}
        hidden={group.active === SETTINGS_PATH}
        onReady={handleReady}
      />
      {dragging && (
        <div
          className="drop-overlay"
          onDragOver={(event) => {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            setZone(zoneAt(event))
          }}
          onDragLeave={() => setZone(null)}
          onDrop={(event) => {
            event.preventDefault()
            const target = zoneAt(event)
            setZone(null)
            onDropZone(target)
          }}
        >
          {zone && <div className={`drop-zone ${zone}`} />}
        </div>
      )}
    </section>
  )
}
