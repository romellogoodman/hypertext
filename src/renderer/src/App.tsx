import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import * as monaco from 'monaco-editor'
import type { DirEntry } from '@shared/types'
import { COMMANDS, type CommandId } from '@shared/commands'
import { loadEditorRuntime, languageDisplayName, type EditorRuntime } from './lib/monaco'
import { applyChromeTheme } from './lib/chrome'
import { BufferStore } from './lib/buffers'
import { loadSetting, saveSetting } from './lib/storage'
import { basename, dirname, isInside } from './lib/paths'
import { hasPrimaryModifier } from './lib/keys'
import { GitDecorations, NO_GIT } from './lib/git'
import { WorkspaceContext, toRelative, type TreeEdit } from './lib/workspaceContext'
import { Sidebar, type SidebarView } from './components/Sidebar'
import type { ReplaceAllArgs, SearchFocusRequest, SearchViewHandle } from './components/SearchView'
import { buildSearchRegex, replacementFor, type SearchMatch } from '@shared/search'
import { Tabs } from './components/Tabs'
import { EditorPane } from './components/EditorPane'
import { StatusBar } from './components/StatusBar'
import { CommandBar, type PaletteCommand } from './components/CommandBar'
import { EmptyState } from './components/EmptyState'
import { ShortcutsSheet } from './components/ShortcutsSheet'

const DEFAULT_THEME = 'github-dark'
const buffers = new BufferStore()

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Errors from main arrive wrapped ("Error invoking remote method 'x': Error: EEXIST: ..."). */
function fsErrorMessage(error: unknown): string {
  const raw = errorMessage(error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  if (/EEXIST|already exists/.test(raw)) return 'Something with that name already exists'
  if (/ENOENT/.test(raw)) return 'That file or folder no longer exists'
  if (/EACCES|EPERM/.test(raw)) return 'Permission denied'
  return raw
}

function accelerator(id: CommandId): string {
  return COMMANDS.find((command) => command.id === id)?.accelerator ?? ''
}

const isMac = window.api.platform === 'darwin'

interface BarSession {
  id: number
  query: string
  /** Monaco's editor actions at the moment the bar opened. */
  editorActions: PaletteCommand[]
}

export default function App(): React.JSX.Element {
  const [runtime, setRuntime] = useState<EditorRuntime | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [root, setRoot] = useState<string | null>(null)
  const [entries, setEntries] = useState<DirEntry[]>([])
  const [treeKey, setTreeKey] = useState(0)
  const [openPaths, setOpenPaths] = useState<string[]>([])
  const [activePath, setActivePath] = useState<string | null>(null)
  const [recent, setRecent] = useState<string[]>([])
  const [closedTabs, setClosedTabs] = useState<string[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [themeId, setThemeId] = useState(() => loadSetting('theme') ?? DEFAULT_THEME)
  const [sidebarVisible, setSidebarVisible] = useState(() => loadSetting('sidebar') !== 'hidden')
  const [files, setFiles] = useState<string[]>([])
  const [git, setGit] = useState<GitDecorations>(NO_GIT)
  const [dirVersions, setDirVersions] = useState<Map<string, number>>(() => new Map())
  const [bar, setBar] = useState<BarSession | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [treeEdit, setTreeEdit] = useState<TreeEdit | null>(null)
  const [treeEditError, setTreeEditError] = useState<string | null>(null)
  const [sidebarView, setSidebarView] = useState<SidebarView>('explorer')
  const [searchRequest, setSearchRequest] = useState<(SearchFocusRequest & { id: number }) | null>(
    null
  )
  const searchRef = useRef<SearchViewHandle>(null)
  const pendingRevealRef = useRef<{ path: string; match: SearchMatch } | null>(null)

  // The root the workspace events should match. A ref because events can
  // arrive before React has re-rendered with the new root.
  const rootRef = useRef<string | null>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const handleEditorReady = useCallback((editor: monaco.editor.IStandaloneCodeEditor | null) => {
    editorRef.current = editor
  }, [])

  const dirtyKey = useSyncExternalStore(buffers.subscribe, buffers.dirtyKey)
  const dirty = useMemo(() => new Set(dirtyKey ? dirtyKey.split('\n') : []), [dirtyKey])
  const conflictKey = useSyncExternalStore(buffers.subscribe, buffers.conflictKey)
  const conflicts = useMemo(
    () => new Set(conflictKey ? conflictKey.split('\n') : []),
    [conflictKey]
  )
  const activeModel = activePath ? buffers.get(activePath) : null

  // Apply the theme to Monaco and to the surrounding chrome.
  useEffect(() => {
    if (!runtime) return
    const id = runtime.themes.some((theme) => theme.id === themeId) ? themeId : DEFAULT_THEME
    monaco.editor.setTheme(id)
    applyChromeTheme(runtime.highlighter.getTheme(id))
    saveSetting('theme', id)
  }, [runtime, themeId])

  useEffect(() => {
    saveSetting('sidebar', sidebarVisible ? 'visible' : 'hidden')
  }, [sidebarVisible])

  const openFolder = useCallback(async (path?: string) => {
    const unsaved = buffers.dirtyPaths().length
    if (unsaved > 0 && !window.api.confirmDiscard(unsaved)) return
    try {
      const result = await window.api.openFolder(path)
      if (!result) return
      rootRef.current = result.root
      buffers.disposeAll()
      setOpenPaths([])
      setActivePath(null)
      setRecent([])
      setClosedTabs([])
      setFiles([])
      setGit(NO_GIT)
      setDirVersions(new Map())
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

  // Boot Monaco and Shiki once. Opening the initial path happens in a
  // separate effect below, once openPath exists.
  useEffect(() => {
    let cancelled = false
    loadEditorRuntime().then(
      (loaded) => {
        if (!cancelled) setRuntime(loaded)
      },
      (error) => {
        if (!cancelled) setFatal(errorMessage(error))
      }
    )
    return () => {
      cancelled = true
    }
  }, [])

  // Index, watcher, and git updates pushed from main.
  useEffect(
    () =>
      window.api.onWorkspaceEvent((event) => {
        if (event.root !== rootRef.current) return
        if (event.type === 'index') {
          setFiles(event.files)
        } else if (event.type === 'git') {
          setGit(new GitDecorations(event.state))
        } else if (event.type === 'changed') {
          setDirVersions((previous) => {
            const next = new Map(previous)
            for (const dir of event.dirs) next.set(dir, (next.get(dir) ?? 0) + 1)
            return next
          })
          if (event.dirs.includes(event.root)) {
            window.api.readDir(event.root).then(setEntries, () => {})
          }
        }
      }),
    []
  )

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
      setOpenPaths((paths) => (paths.includes(path) ? paths : [...paths, path]))
      setRecent((list) => [path, ...list.filter((candidate) => candidate !== path)].slice(0, 50))
      setActivePath(path)
    },
    [runtime]
  )

  const revealMatch = useCallback((match: SearchMatch) => {
    const editor = editorRef.current
    if (!editor) return
    const range = new monaco.Range(
      match.line,
      match.column,
      match.line,
      match.column + match.length
    )
    editor.setSelection(range)
    editor.revealRangeInCenter(range)
    editor.focus()
  }, [])

  // A search result was clicked: open the file, then select the match once
  // the editor shows that file (the effect below handles the async case).
  const openMatch = useCallback(
    async (relativePath: string, match: SearchMatch) => {
      const path = root ? `${root}/${relativePath}` : relativePath
      const current = editorRef.current?.getModel()?.uri.toString()
      if (current === monaco.Uri.file(path).toString()) {
        revealMatch(match)
        return
      }
      pendingRevealRef.current = { path, match }
      await openFile(path)
    },
    [root, openFile, revealMatch]
  )

  useEffect(() => {
    const pending = pendingRevealRef.current
    if (!pending || activePath !== pending.path) return
    pendingRevealRef.current = null
    revealMatch(pending.match)
  }, [activePath, activeModel, revealMatch])

  // Replace All: open buffers get an undoable edit and a save, the rest are
  // rewritten by main. Both sides use the same regex from src/shared/search.ts.
  const replaceAll = useCallback(
    async ({ query, options, replacement, paths, matchCount }: ReplaceAllArgs) => {
      if (!root || !window.api.confirmReplace(matchCount, paths.length)) return
      const regex = buildSearchRegex(query, options)
      if (!regex) return
      const literal = replacementFor(replacement, options)
      const closed: string[] = []
      let changed = 0
      for (const rel of paths) {
        const path = `${root}/${rel}`
        const model = buffers.get(path)
        if (!model) {
          closed.push(rel)
          continue
        }
        const text = model.getValue()
        const updated = text.replace(regex, literal)
        if (updated === text) continue
        model.pushEditOperations(
          [],
          [{ range: model.getFullModelRange(), text: updated }],
          () => null
        )
        try {
          await window.api.writeFile(path, updated)
          buffers.markSaved(path)
          changed++
        } catch (error) {
          setNotice(`Save failed: ${errorMessage(error)}`)
        }
      }
      try {
        changed += await window.api.replaceInFiles({ query, options, replacement, paths: closed })
      } catch (error) {
        setNotice(`Replace failed: ${errorMessage(error)}`)
        return
      }
      setNotice(`Replaced in ${changed} ${changed === 1 ? 'file' : 'files'}`)
    },
    [root]
  )

  const showSearch = useCallback((request: SearchFocusRequest = {}) => {
    setSidebarVisible(true)
    setSidebarView('search')
    setSearchRequest((current) => ({ id: (current?.id ?? 0) + 1, ...request }))
  }, [])

  // Focus the search input after the sidebar has rendered it.
  useEffect(() => {
    if (searchRequest) searchRef.current?.focus(searchRequest)
  }, [searchRequest])

  // A path from the OS, the command line, or a drop: folders open as the
  // root; files open as a tab, switching folders first if they live elsewhere.
  const openPath = useCallback(
    async (path: string) => {
      const kind = await window.api.inspectPath(path)
      if (kind === 'directory') {
        await openFolder(path)
      } else if (kind === 'file') {
        if (!isInside(rootRef.current, path)) {
          await openFolder(dirname(path))
          if (rootRef.current !== dirname(path)) return
        }
        await openFile(path)
      } else {
        setNotice(`Can't open ${basename(path)}: it does not exist`)
      }
    },
    [openFolder, openFile]
  )

  // Open what we were launched with, or the last folder. Runs once the
  // editor runtime is ready; the ref guards the dev double-mount.
  const bootedRef = useRef(false)
  useEffect(() => {
    if (!runtime || bootedRef.current) return
    bootedRef.current = true
    window.api.getInitialPath().then((initial) => {
      const target = initial ?? loadSetting('lastFolder')
      if (target) void openPath(target)
    })
  }, [runtime, openPath])

  useEffect(() => window.api.onOpenPath((path) => void openPath(path)), [openPath])

  // Dropping a file or folder anywhere on the window opens it. Capture phase,
  // so Monaco's own text-drop handling does not swallow file drops.
  useEffect(() => {
    const onDragOver = (event: DragEvent): void => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
    }
    const onDrop = (event: DragEvent): void => {
      const file = event.dataTransfer?.files[0]
      if (!file) return
      event.preventDefault()
      event.stopPropagation()
      void openPath(window.api.pathForFile(file))
    }
    document.addEventListener('dragover', onDragOver, true)
    document.addEventListener('drop', onDrop, true)
    return () => {
      document.removeEventListener('dragover', onDragOver, true)
      document.removeEventListener('drop', onDrop, true)
    }
  }, [openPath])

  // Files changed on disk: reload clean buffers silently, flag dirty ones.
  useEffect(
    () =>
      window.api.onWorkspaceEvent((event) => {
        if (event.type !== 'files-changed' || event.root !== rootRef.current) return
        for (const path of event.paths) {
          if (!buffers.get(path)) continue
          window.api.readFile(path).then(
            (content) => {
              if (content === buffers.savedTextOf(path)) return
              if (buffers.isDirty(path)) buffers.markConflict(path)
              else buffers.replaceFromDisk(path, content)
            },
            () => buffers.markConflict(path)
          )
        }
      }),
    []
  )

  const closeTab = useCallback(
    (path: string) => {
      if (buffers.isDirty(path) && !window.api.confirmDiscard(1)) return
      buffers.close(path)
      const index = openPaths.indexOf(path)
      const remaining = openPaths.filter((candidate) => candidate !== path)
      setOpenPaths(remaining)
      setClosedTabs((stack) =>
        [...stack.filter((candidate) => candidate !== path), path].slice(-20)
      )
      if (activePath === path) {
        setActivePath(remaining[Math.min(index, remaining.length - 1)] ?? null)
      }
    },
    [openPaths, activePath]
  )

  const cycleTab = useCallback(
    (delta: 1 | -1) => {
      if (!activePath || openPaths.length < 2) return
      const index = openPaths.indexOf(activePath)
      setActivePath(openPaths[(index + delta + openPaths.length) % openPaths.length])
    },
    [openPaths, activePath]
  )

  // Delete from the context menu: main confirms and trashes; we close tabs.
  const deletePath = useCallback(
    async (path: string) => {
      const affected = openPaths.filter((open) => open === path || open.startsWith(path + '/'))
      const dirtyCount = affected.filter((open) => buffers.isDirty(open)).length
      if (dirtyCount > 0 && !window.api.confirmDiscard(dirtyCount)) return
      try {
        if (!(await window.api.trashPath(path))) return
      } catch (error) {
        setNotice(`Delete failed: ${fsErrorMessage(error)}`)
        return
      }
      for (const open of affected) buffers.close(open)
      const remaining = openPaths.filter((open) => !affected.includes(open))
      setOpenPaths(remaining)
      if (activePath && affected.includes(activePath)) setActivePath(remaining[0] ?? null)
      setNotice(`Moved ${basename(path)} to the Trash`)
    },
    [openPaths, activePath]
  )

  const cancelTreeEdit = useCallback(() => {
    setTreeEdit(null)
    setTreeEditError(null)
  }, [])

  // New File, New Folder, and Rename all end here with the typed name.
  const submitTreeEdit = useCallback(
    async (name: string) => {
      if (!treeEdit) return
      if (/[\\/]/.test(name) || name === '.' || name === '..') {
        setTreeEditError('Names cannot contain slashes')
        return
      }
      try {
        if (treeEdit.kind === 'rename') {
          const from = treeEdit.path
          const to = `${dirname(from)}/${name}`
          const affected = openPaths.filter((open) => open === from || open.startsWith(from + '/'))
          if (affected.some((open) => buffers.isDirty(open))) {
            setTreeEditError('Save your changes before renaming')
            return
          }
          await window.api.renamePath(from, to)
          // Move open tabs to their new paths, keeping content and history.
          const mapping = new Map(affected.map((open) => [open, to + open.slice(from.length)]))
          for (const [oldPath, newPath] of mapping) {
            const content = buffers.get(oldPath)?.getValue() ?? ''
            buffers.close(oldPath)
            buffers.open(newPath, content)
          }
          const remap = (candidate: string): string => mapping.get(candidate) ?? candidate
          setOpenPaths((paths) => paths.map(remap))
          setRecent((list) => list.map(remap))
          setClosedTabs((stack) => stack.map(remap))
          setActivePath((current) => (current ? remap(current) : current))
        } else {
          const target = `${treeEdit.parent}/${name}`
          if (treeEdit.kind === 'new-folder') {
            await window.api.createDirectory(target)
          } else {
            await window.api.createFile(target)
            await openFile(target)
          }
        }
        setTreeEdit(null)
        setTreeEditError(null)
      } catch (error) {
        setTreeEditError(fsErrorMessage(error))
      }
    },
    [treeEdit, openPaths, openFile]
  )

  useEffect(
    () =>
      window.api.onContextAction(({ action, path }) => {
        switch (action) {
          case 'new-file':
          case 'new-folder':
            setTreeEditError(null)
            setTreeEdit({ kind: action, parent: path })
            break
          case 'rename':
            setTreeEditError(null)
            setTreeEdit({ kind: 'rename', path })
            break
          case 'delete':
            void deletePath(path)
            break
          case 'find-in-folder':
            showSearch({ include: toRelative(rootRef.current, path) || '.' })
            break
        }
      }),
    [deletePath, showSearch]
  )

  const saveActive = useCallback(async () => {
    const model = activePath ? buffers.get(activePath) : null
    if (!activePath || !model) return
    if (buffers.hasConflict(activePath)) {
      const choice = window.api.confirmOverwrite(basename(activePath))
      if (choice === 'cancel') return
      if (choice === 'reload') {
        try {
          buffers.replaceFromDisk(activePath, await window.api.readFile(activePath))
        } catch (error) {
          setNotice(`Reload failed: ${errorMessage(error)}`)
        }
        return
      }
    }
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

  const gotoLine = useCallback((line: number) => {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!editor || !model) return
    const target = Math.max(1, Math.min(line, model.getLineCount()))
    editor.revealLineInCenter(target)
    editor.setPosition({ lineNumber: target, column: 1 })
    editor.focus()
  }, [])

  const openBar = useCallback((query: string) => {
    const editor = editorRef.current
    const editorActions: PaletteCommand[] =
      editor && editor.getModel()
        ? editor
            .getSupportedActions()
            .filter((action) => action.label)
            .map((action) => ({
              id: `editor:${action.id}`,
              label: action.label,
              run: () => {
                editor.focus()
                void action.run()
              }
            }))
        : []
    setBar((current) => ({ id: (current?.id ?? 0) + 1, query, editorActions }))
  }, [])

  const closeBar = useCallback(() => {
    setBar(null)
    editorRef.current?.focus()
  }, [])

  // Every command, whether it came from a menu accelerator or the palette.
  const runCommand = useCallback(
    (id: CommandId) => {
      switch (id) {
        case 'open-folder':
          void openFolder()
          break
        case 'save':
          void saveActive()
          break
        case 'refresh':
          void refresh()
          break
        case 'close-tab':
          if (activePath) closeTab(activePath)
          else window.close()
          break
        case 'reopen-closed-tab': {
          const path = closedTabs[closedTabs.length - 1]
          if (!path) break
          setClosedTabs((stack) => stack.slice(0, -1))
          void openFile(path)
          break
        }
        case 'next-tab':
          cycleTab(1)
          break
        case 'previous-tab':
          cycleTab(-1)
          break
        case 'reveal-in-finder':
          if (activePath) window.api.revealInFinder(activePath)
          break
        case 'copy-path':
          if (activePath) void navigator.clipboard.writeText(activePath)
          break
        case 'copy-relative-path':
          if (activePath) void navigator.clipboard.writeText(toRelative(root, activePath))
          break
        case 'toggle-sidebar':
          setSidebarVisible((visible) => !visible)
          break
        case 'show-explorer':
          setSidebarVisible(true)
          setSidebarView('explorer')
          break
        case 'find-in-files': {
          const editor = editorRef.current
          const selection = editor?.getSelection()
          const selected =
            editor &&
            selection &&
            !selection.isEmpty() &&
            selection.startLineNumber === selection.endLineNumber
              ? editor.getModel()?.getValueInRange(selection)
              : undefined
          showSearch({ query: selected || undefined })
          break
        }
        case 'quick-open':
          openBar('')
          break
        case 'command-palette':
          openBar('>')
          break
        case 'keyboard-shortcuts':
          setSheetOpen((open) => !open)
          break
      }
    },
    [
      openFolder,
      saveActive,
      refresh,
      closeTab,
      cycleTab,
      openFile,
      openBar,
      showSearch,
      activePath,
      closedTabs,
      root
    ]
  )

  useEffect(() => window.api.onMenuAction(runCommand), [runCommand])

  // Cmd/Ctrl+1..9 jumps to a tab. Not a menu item, so handled here.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!hasPrimaryModifier(event) || event.shiftKey || event.altKey) return
      if (!/^[1-9]$/.test(event.key)) return
      const path = openPaths[Number(event.key) - 1]
      if (!path) return
      event.preventDefault()
      setActivePath(path)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [openPaths])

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

  // The ">" palette: app commands, then Monaco's own editor actions.
  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    if (!bar) return []
    const app: PaletteCommand[] = COMMANDS.filter(
      (command) => command.id !== 'quick-open' && command.id !== 'command-palette'
    ).map((command) => ({
      id: command.id,
      label: command.label.replace(/…$/, ''),
      accelerator: command.accelerator,
      run: () => runCommand(command.id)
    }))
    return [...app, ...bar.editorActions]
  }, [bar, runCommand])

  const workspace = useMemo(
    () => ({
      root,
      git,
      dirVersions,
      edit: treeEdit,
      editError: treeEditError,
      onEditSubmit: (name: string) => void submitTreeEdit(name),
      onEditCancel: cancelTreeEdit
    }),
    [root, git, dirVersions, treeEdit, treeEditError, submitTreeEdit, cancelTreeEdit]
  )
  const recentRelative = useMemo(() => recent.map((path) => toRelative(root, path)), [recent, root])
  const appClass = ['app', isMac && 'is-mac', !sidebarVisible && 'sidebar-hidden']
    .filter(Boolean)
    .join(' ')

  return (
    <WorkspaceContext.Provider value={workspace}>
      <div className={appClass}>
        <header className="titlebar">
          <CommandBar
            root={root}
            session={bar}
            files={files}
            recent={recentRelative}
            commands={paletteCommands}
            onOpen={() => openBar('')}
            onClose={closeBar}
            onOpenFile={(relative) => void openFile(root ? `${root}/${relative}` : relative)}
            onGotoLine={gotoLine}
          />
        </header>
        {sidebarVisible && root && (
          <Sidebar
            root={root}
            view={sidebarView}
            onViewChange={setSidebarView}
            searchRef={searchRef}
            onOpenMatch={(relativePath, match) => void openMatch(relativePath, match)}
            onReplaceAll={replaceAll}
            entries={entries}
            treeKey={treeKey}
            activePath={activePath}
            dirty={dirty}
            onOpenFile={(path) => void openFile(path)}
          />
        )}
        {sidebarVisible && !root && <aside className="sidebar" />}
        <main className="main">
          {fatal ? (
            <EmptyState title="The editor failed to load" detail={fatal} />
          ) : !runtime ? (
            <EmptyState title="Loading editor…" />
          ) : (
            <>
              <Tabs
                paths={openPaths}
                activePath={activePath}
                dirty={dirty}
                conflicts={conflicts}
                onSelect={setActivePath}
                onClose={closeTab}
              />
              <EditorPane model={activeModel} onReady={handleEditorReady} />
              {!activeModel &&
                (root ? (
                  <EmptyState
                    hints={[
                      { label: 'Go to File', accelerator: accelerator('quick-open') },
                      { label: 'Command Palette', accelerator: accelerator('command-palette') },
                      { label: 'Toggle Sidebar', accelerator: accelerator('toggle-sidebar') },
                      {
                        label: 'Keyboard Shortcuts',
                        accelerator: accelerator('keyboard-shortcuts')
                      }
                    ]}
                  />
                ) : (
                  <EmptyState
                    hints={[{ label: 'Open Folder', accelerator: accelerator('open-folder') }]}
                  >
                    <button type="button" className="button" onClick={() => void openFolder()}>
                      Open Folder…
                    </button>
                  </EmptyState>
                ))}
            </>
          )}
        </main>
        <StatusBar
          root={root}
          activePath={activePath}
          isDirty={activePath !== null && dirty.has(activePath)}
          language={activeModel ? languageDisplayName(activeModel.getLanguageId()) : null}
          notice={
            notice ??
            (activePath && conflicts.has(activePath)
              ? 'Changed on disk. Save to choose overwrite or reload.'
              : null)
          }
          git={git}
          themeId={themeId}
          themes={runtime?.themes ?? []}
          onThemeChange={setThemeId}
        />
        {sheetOpen && <ShortcutsSheet onClose={() => setSheetOpen(false)} />}
      </div>
    </WorkspaceContext.Provider>
  )
}
