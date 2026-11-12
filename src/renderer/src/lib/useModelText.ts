import { useEffect, useState } from 'react'
import type * as monaco from 'monaco-editor'

/**
 * A buffer's text for a preview: what the editor holds, not what is on disk,
 * so unsaved edits show. Follows edits a beat behind so typing in a split
 * does not re-render the preview on every key.
 */
export function useModelText(model: monaco.editor.ITextModel): string {
  const [text, setText] = useState(() => model.getValue())
  useEffect(() => {
    let timer = 0
    const subscription = model.onDidChangeContent(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setText(model.getValue()), 150)
    })
    return () => {
      window.clearTimeout(timer)
      subscription.dispose()
    }
  }, [model])
  return text
}
