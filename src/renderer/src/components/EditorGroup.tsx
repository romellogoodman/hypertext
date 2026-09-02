import { useCallback } from 'react'
import * as monaco from 'monaco-editor'
import type { Group } from '../lib/layout'
import { Tabs } from './Tabs'
import { EditorPane } from './EditorPane'

interface Props {
  group: Group
  active: boolean
  /** More than one group on screen: inactive ones render dimmer. */
  multiple: boolean
  model: monaco.editor.ITextModel | null
  dirty: Set<string>
  conflicts: Set<string>
  onActivate: () => void
  onSelect: (path: string) => void
  onClose: (path: string) => void
  onEditorReady: (groupId: string, editor: monaco.editor.IStandaloneCodeEditor | null) => void
  children?: React.ReactNode
}

// One editor group: its own tab strip and its own Monaco instance. Clicking
// or focusing anywhere inside makes it the active group.
export function EditorGroup({
  group,
  active,
  multiple,
  model,
  dirty,
  conflicts,
  onActivate,
  onSelect,
  onClose,
  onEditorReady,
  children
}: Props): React.JSX.Element {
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
        paths={group.paths}
        activePath={group.active}
        dirty={dirty}
        conflicts={conflicts}
        onSelect={onSelect}
        onClose={onClose}
      />
      <EditorPane model={model} onReady={handleReady} />
      {children}
    </section>
  )
}
