import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import * as monaco from 'monaco-editor'
import type { DirEntry } from '@shared/types'
import { loadEditorRuntime, languageDisplayName, type EditorRuntime } from './lib/monaco'
import { applyChromeTheme } from './lib/chrome'
import { BufferStore } from './lib/buffers'
import { loadSetting, saveSetting } from './lib/storage'
import { basename } from './lib/paths'
import { Sidebar } from './components/Sidebar'
import { EditorPane } from './components/EditorPane'
import { StatusBar } from './components/StatusBar'

const DEFAULT_THEME = 'github-dark'
const buffers = new BufferStore()

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const isMac = window.api.platform === 'darwin'
const modKey = isMac ? '⌘' : 'Ctrl+'

export default function App(): React.JSX.Element {
  const [runtime, setRuntime] = useState<EditorRuntime | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [root, setRoot] = useState<string | null>(null)
  const [entries, setEntries] = useState<DirEntry[]>([])
  const [treeKey, setTreeKey] = useState(0)
  const [activePath, setActivePath] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [themeId, setThemeId] = useState(() => loadSetting('theme') ?? DEFAULT_THEME)

  const dirtyKey = useSyncExternalStore(buffers.subscribe, buffers.dirtyKey)
  const dirty = useMemo(() => new Set(dirtyKey ? dirtyKey.split('\n') : []), [dirtyKey])
  const activeModel = activePath ? buffers.get(activePath) : null

  // Apply the theme to Monaco and to the surrounding chrome.
  useEffect(() => {
    if (!runtime) return
    const id = runtime.themes.some((theme) => theme.id === themeId) ? themeId : DEFAULT_THEME
    monaco.editor.setTheme(id)
    applyChromeTheme(runtime.highlighter.getTheme(id))
    saveSetting('theme', id)
  }, [runtime, themeId])

  const openFolder = useCallback(async (path?: string) => {
    const unsaved = buffers.dirtyPaths().length
    if (unsaved > 0 && !window.api.confirmDiscard(unsaved)) return
    try {
      const result = await window.api.openFolder(path)
      if (!result) return
      buffers.disposeAll()
      setActivePath(null)
      setNotice(null)
      setRoot(result.root)
      setEntries(result.entries)
      setTreeKey((key) => key + 1)
      saveSetting('lastFolder', result.root)
    } catch (error) {
      setNotice(
        path ? `Couldn't reopen ${basename(path)}: ${errorMessage(error)}` : errorMessage(error)
      )
      if (path) saveSetting('lastFolder', null)
    }
  }, [])

  // Boot Monaco and Shiki once, then open the folder from the command line or
  // the last one used. The cancelled
  // flag keeps React's development double-mount from opening it twice.
  useEffect(() => {
    let cancelled = false
    loadEditorRuntime().then(
      async (loaded) => {
        if (cancelled) return
        setRuntime(loaded)
        const initial = (await window.api.getInitialFolder()) ?? loadSetting('lastFolder')
        if (initial) void openFolder(initial)
      },
      (error) => {
        if (!cancelled) setFatal(errorMessage(error))
      }
    )
    return () => {
      cancelled = true
    }
  }, [openFolder])

  const refresh = useCallback(async () => {
    if (!root) return
    try {
      setEntries(await window.api.readDir(root))
      setTreeKey((key) => key + 1)
    } catch (error) {
      setNotice(errorMessage(error))
    }
  }, [root])

  const openFile = useCallback(
    async (path: string) => {
      if (!runtime) return
      setNotice(null)
      if (!buffers.get(path)) {
        try {
          buffers.open(path, await window.api.readFile(path))
        } catch (error) {
          setNotice(`${basename(path)}: ${errorMessage(error)}`)
          return
        }
      }
      setActivePath(path)
    },
    [runtime]
  )

  const saveActive = useCallback(async () => {
    const model = activePath ? buffers.get(activePath) : null
    if (!activePath || !model) return
    try {
      await window.api.writeFile(activePath, model.getValue())
      buffers.markSaved(activePath)
      setNotice(`Saved ${basename(activePath)}`)
      window.setTimeout(
        () => setNotice((current) => (current?.startsWith('Saved ') ? null : current)),
        1500
      )
    } catch (error) {
      setNotice(`Save failed: ${errorMessage(error)}`)
    }
  }, [activePath])

  // App menu (File > Open Folder…, File > Save) and their shortcuts.
  useEffect(
    () =>
      window.api.onMenuAction((action) => {
        if (action === 'open-folder') void openFolder()
        if (action === 'save') void saveActive()
      }),
    [openFolder, saveActive]
  )

  // Refuse to close the window over unsaved changes unless the user confirms.
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent): void => {
      const unsaved = buffers.dirtyPaths().length
      if (unsaved > 0 && !window.api.confirmDiscard(unsaved)) {
        event.preventDefault()
        event.returnValue = false
      }
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [])

  return (
    <div className={`app${isMac ? ' is-mac' : ''}`}>
      <Sidebar
        root={root}
        entries={entries}
        treeKey={treeKey}
        activePath={activePath}
        dirty={dirty}
        onOpenFile={(path) => void openFile(path)}
        onOpenFolder={() => void openFolder()}
        onRefresh={() => void refresh()}
      />
      <main className="main">
        {fatal ? (
          <Empty title="The editor failed to load" detail={fatal} />
        ) : !runtime ? (
          <Empty title="Loading editor…" />
        ) : (
          <>
            <EditorPane model={activeModel} />
            {!activeModel &&
              (root ? (
                <Empty
                  title="Pick a file"
                  detail="Select a file in the sidebar to start editing."
                />
              ) : (
                <Empty title="Open a folder to get started" detail={`Or press ${modKey}O.`}>
                  <button type="button" className="button" onClick={() => void openFolder()}>
                    Open Folder…
                  </button>
                </Empty>
              ))}
          </>
        )}
      </main>
      <StatusBar
        root={root}
        activePath={activePath}
        isDirty={activePath !== null && dirty.has(activePath)}
        language={activeModel ? languageDisplayName(activeModel.getLanguageId()) : null}
        notice={notice}
        themeId={themeId}
        themes={runtime?.themes ?? []}
        onThemeChange={setThemeId}
      />
    </div>
  )
}

function Empty({
  title,
  detail,
  children
}: {
  title: string
  detail?: string
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="empty">
      <div className="empty-inner">
        <h1>{title}</h1>
        {detail && <p>{detail}</p>}
        {children}
      </div>
    </div>
  )
}
