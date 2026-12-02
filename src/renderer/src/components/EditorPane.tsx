import { useEffect, useRef } from 'react'
import * as monaco from 'monaco-editor'
import type { Settings } from '@shared/settings'

const LARGE_FILE_CHARS = 5_000_000
const PROSE_LANGUAGES = new Set(['markdown', 'mdx', 'plaintext'])

interface Props {
  model: monaco.editor.ITextModel | null
  settings: Settings
  /** Keep the instance alive but out of view (the Settings tab is showing). */
  hidden?: boolean
  /** Called once with the editor instance. Must be a stable function. */
  onReady: (editor: monaco.editor.IStandaloneCodeEditor | null) => void
}

// A single Monaco editor instance that lives for the life of the app. Files
// are swapped in by changing the model; scroll and cursor positions are saved
// per model so returning to a file lands where you left it.
export function EditorPane({ model, settings, hidden = false, onReady }: Props): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const viewStates = useRef(new Map<string, monaco.editor.ICodeEditorViewState | null>())

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const editor = monaco.editor.create(container, {
      model: null,
      automaticLayout: true,
      fontFamily: settings.fontFamily,
      fontSize: settings.fontSize,
      wordWrap: settings.wordWrap ? 'bounded' : 'off',
      wordWrapColumn: settings.wrapColumn,
      lineHeight: 20,
      fontLigatures: true,
      tabSize: 2,
      minimap: { enabled: settings.minimap },
      fixedOverflowWidgets: true,
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      cursorBlinking: 'smooth',
      cursorSmoothCaretAnimation: 'off',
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- settings are applied by the effect below
  }, [onReady])

  useEffect(() => {
    editorRef.current?.updateOptions({
      fontFamily: settings.fontFamily,
      fontSize: settings.fontSize,
      wordWrap: settings.wordWrap ? 'bounded' : 'off',
      wordWrapColumn: settings.wrapColumn
    })
  }, [settings.fontFamily, settings.fontSize, settings.wordWrap, settings.wrapColumn])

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
    // Prose gets no popup while typing: with no language service behind it,
    // the list is only words already in the file. Ctrl+Space still asks.
    // Code goes back to Monaco's default (undefined), not `true`, which
    // would also turn the popup on inside comments and strings.
    const prose = model !== null && PROSE_LANGUAGES.has(model.getLanguageId())
    editor.updateOptions({
      occurrencesHighlight: large ? 'off' : 'singleFile',
      folding: !large,
      minimap: { enabled: settings.minimap, renderCharacters: !large },
      wordBasedSuggestions: large ? 'off' : 'currentDocument',
      quickSuggestions: prose ? false : undefined
    })
    if (model) {
      const saved = viewStates.current.get(model.uri.toString())
      if (saved) editor.restoreViewState(saved)
      editor.focus()
    }
  }, [model, settings.minimap])

  return <div ref={containerRef} className="editor" hidden={hidden} />
}
