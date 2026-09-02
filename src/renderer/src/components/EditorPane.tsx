import { useEffect, useRef } from 'react'
import * as monaco from 'monaco-editor'

const LARGE_FILE_CHARS = 5_000_000

interface Props {
  model: monaco.editor.ITextModel | null
  /** Called once with the editor instance. Must be a stable function. */
  onReady: (editor: monaco.editor.IStandaloneCodeEditor | null) => void
}

// A single Monaco editor instance that lives for the life of the app. Files
// are swapped in by changing the model; scroll and cursor positions are saved
// per model so returning to a file lands where you left it.
export function EditorPane({ model, onReady }: Props): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const viewStates = useRef(new Map<string, monaco.editor.ICodeEditorViewState | null>())

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const editor = monaco.editor.create(container, {
      model: null,
      automaticLayout: true,
      fontFamily: '"SF Mono", Menlo, Monaco, "JetBrains Mono", "Fira Code", Consolas, monospace',
      fontSize: 13,
      lineHeight: 20,
      fontLigatures: true,
      tabSize: 2,
      minimap: { enabled: true },
      fixedOverflowWidgets: true,
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      cursorBlinking: 'smooth',
      cursorSmoothCaretAnimation: 'on',
      renderLineHighlight: 'line',
      padding: { top: 12, bottom: 12 },
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: 'active' }
    })
    editorRef.current = editor
    onReady(editor)
    return () => {
      onReady(null)
      editor.dispose()
      editorRef.current = null
    }
  }, [onReady])

  useEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    const previous = editor.getModel()
    if (previous && !previous.isDisposed()) {
      viewStates.current.set(previous.uri.toString(), editor.saveViewState())
    }
    editor.setModel(model)
    // Above Monaco's own 5 MB bracket-pair cutoff, drop the features that
    // scan the whole document on the main thread per cursor move or edit.
    const large = model !== null && model.getValueLength() > LARGE_FILE_CHARS
    editor.updateOptions(
      large
        ? {
            occurrencesHighlight: 'off',
            folding: false,
            minimap: { enabled: true, renderCharacters: false },
            wordBasedSuggestions: 'off'
          }
        : {
            occurrencesHighlight: 'singleFile',
            folding: true,
            minimap: { enabled: true, renderCharacters: true },
            wordBasedSuggestions: 'currentDocument'
          }
    )
    if (model) {
      const saved = viewStates.current.get(model.uri.toString())
      if (saved) editor.restoreViewState(saved)
      editor.focus()
    }
  }, [model])

  return <div ref={containerRef} className="editor" />
}
