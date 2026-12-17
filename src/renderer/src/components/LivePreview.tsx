import { useEffect, useRef } from 'react'
import type * as monaco from 'monaco-editor'
import { extensionOf, fileUrl } from '@shared/viewers'
import type { Settings } from '@shared/settings'
import type { EditorRuntime } from '../lib/monaco'
import {
  createLiveEditor,
  type LiveEditor,
  type LiveEditorSettings
} from '../lib/livePreview/editor'
import { dirname, resolveRelative } from '../lib/paths'
import { useFileVersion } from '../lib/workspaceStore'

interface Props {
  groupId: string
  path: string
  model: monaco.editor.ITextModel
  settings: Settings
  runtime: EditorRuntime | null
  themeId: string
  onOpenFile: (path: string) => void
  /** Called with the editor once it exists and with null when it goes; must be stable. */
  onReady: (groupId: string, editor: LiveEditor | null) => void
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i

function decodePath(url: string): string {
  try {
    return decodeURI(url)
  } catch {
    return url
  }
}

function editorSettings(settings: Settings): LiveEditorSettings {
  return {
    fontSize: settings.fontSize,
    codeFont: settings.fontFamily,
    tabSize: settings.tabSize,
    insertSpaces: settings.insertSpaces
  }
}

// A Markdown tab in live preview (Toggle Live Preview): CodeMirror over the
// same buffer the source editor holds, with the markup hidden away from the
// cursor. Images relative to the file load through the `hypertext-file:`
// scheme; ⌘-click on a link opens it the way the reading preview would.
export function LivePreview({
  groupId,
  path,
  model,
  settings,
  runtime,
  themeId,
  onOpenFile,
  onReady
}: Props): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<LiveEditor | null>(null)
  const version = useFileVersion(path)
  // The editor is made once per model; these let its callbacks see the latest values.
  const latest = useRef({ path, version, onOpenFile })
  useEffect(() => {
    latest.current = { path, version, onOpenFile }
  }, [path, version, onOpenFile])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const editor = createLiveEditor(
      host,
      model,
      {
        resolveImage(src) {
          if (SCHEME.test(src) || src.startsWith('//')) return src
          const { path: file, version: v } = latest.current
          return fileUrl(resolveRelative(dirname(file), decodePath(src)), v)
        },
        mdx: extensionOf(path) === 'mdx',
        openLink(href) {
          if (href.startsWith('#')) return
          // Main's window-open handler sends a URL to the default browser.
          if (SCHEME.test(href)) {
            window.open(href)
            return
          }
          const target = decodePath(href.split(/[#?]/)[0])
          const { path: file, onOpenFile: open } = latest.current
          if (target) open(resolveRelative(dirname(file), target))
        }
      },
      editorSettings(settings),
      runtime,
      themeId
    )
    editorRef.current = editor
    onReady(groupId, editor)
    editor.view.focus()
    return () => {
      onReady(groupId, null)
      editor.destroy()
      editorRef.current = null
    }
    // Settings, runtime, and theme are applied by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, groupId, onReady])

  useEffect(() => {
    editorRef.current?.update(editorSettings(settings), runtime, themeId)
  }, [settings, runtime, themeId])

  return <div className="viewer live-preview" ref={hostRef} />
}
