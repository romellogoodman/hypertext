import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import * as monaco from 'monaco-editor'
import type { Backup, DirEntry, GitBranch, GitChange, GitCommit, RecentFolder } from '@shared/types'
import { COMMANDS, type CommandId } from '@shared/commands'
import { buildSearchRegex, replacementFor, type SearchMatch } from '@shared/search'
import {
  DEFAULT_THEME,
  THEMES,
  loadEditorRuntime,
  languageDisplayName,
  type EditorRuntime
} from './lib/monaco'
import { applyChromeTheme } from './lib/chrome'
import fuzzysort from 'fuzzysort'
import { BufferStore, applyMinimalEdit } from './lib/buffers'
import { canFormat, requestFormat, setFormatReporter } from './lib/format'
import { loadSetting, saveSetting } from './lib/storage'
import {
  SETTINGS_PATH,
  UNTITLED_SCHEME,
  basename,
  commitPath,
  commitTarget,
  diffPath,
  diffTarget,
  dirname,
  displayName,
  isInside,
  isUntitled,
  isVirtual
} from './lib/paths'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import { SettingsView } from './components/SettingsView'
import { hasPrimaryModifier } from './lib/keys'
import { GitDecorations, syncActionFor } from './lib/git'
import {
  ChangesView,
  type ChangesTab,
  type CommitDraft,
  type LastCommit
} from './components/ChangesView'
import { workspaceStore } from './lib/workspaceStore'
import { WorkspaceContext, toRelative, type TreeEdit } from './lib/workspaceContext'
import {
  activateInGroup,
  allOpenPaths,
  closeInGroup,
  deserializeLayout,
  groupOrder,
  groupsHolding,
  initialLayout,
  openInGroup,
  moveTab,
  remapPaths,
  serializeLayout,
  setSplitSizes,
  splitGroup,
  withoutPaths,
  type Layout,
  type Side
} from './lib/layout'
import { Sidebar, type SidebarView } from './components/Sidebar'
import type { ReplaceAllArgs, SearchFocusRequest, SearchViewHandle } from './components/SearchView'
import { EditorGroup, type DropZone } from './components/EditorGroup'
import type { TabDrag } from './components/Tabs'
import { LayoutView } from './components/LayoutView'
import { StatusBar } from './components/StatusBar'
import { CommandBar, type PaletteCommand } from './components/CommandBar'
import { EmptyState } from './components/EmptyState'
import { ShortcutsSheet } from './components/ShortcutsSheet'
import { FileViewer, SvgPreview } from './components/FileViewer'
import { extensionOf, previewKind, viewerKind } from '@shared/viewers'
import type { LiveEditor } from './lib/livePreview/editor'

// Views most sessions never open, each with a library behind it
// (@pierre/diffs, marked and DOMPurify). They load the first time one shows,
// so boot neither parses nor runs them.
const DiffView = lazy(() =>
  import('./components/DiffView').then((module) => ({ default: module.DiffView }))
)
const CommitView = lazy(() =>
  import('./components/CommitView').then((module) => ({ default: module.CommitView }))
)
const MarkdownView = lazy(() =>
  import('./components/MarkdownView').then((module) => ({ default: module.MarkdownView }))
)
const LivePreview = lazy(() =>
  import('./components/LivePreview').then((module) => ({ default: module.LivePreview }))
)

/** Markdown that live preview can show. In MDX, the React parts show as code. */
function isLiveMarkdown(path: string): boolean {
  const extension = extensionOf(path)
  return extension === 'md' || extension === 'markdown' || extension === 'mdx'
}

const buffers = new BufferStore()

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Errors from main arrive wrapped ("Error invoking remote method 'x': Error: EEXIST: ..."). */
function ipcErrorMessage(error: unknown): string {
  return errorMessage(error).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
}

function fsErrorMessage(error: unknown): string {
  const raw = ipcErrorMessage(error)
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

type Editor = monaco.editor.IStandaloneCodeEditor

export default function App(): React.JSX.Element {
  const [runtime, setRuntime] = useState<EditorRuntime | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [root, setRoot] = useState<string | null>(null)
  const [entries, setEntries] = useState<DirEntry[]>([])
  const [treeKey, setTreeKey] = useState(0)
  const [layout, setLayout] = useState<Layout>(initialLayout)
  const [recent, setRecent] = useState<string[]>([])
  const [closedTabs, setClosedTabs] = useState<string[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [themeId, setThemeId] = useState(() => loadSetting('theme') ?? DEFAULT_THEME)
  const [sidebarVisible, setSidebarVisible] = useState(() => loadSetting('sidebar') !== 'hidden')
  const [sidebarWidth, setSidebarWidth] = useState(() => Number(loadSetting('sidebarWidth')) || 240)
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS)
  const [indentVersion, setIndentVersion] = useState(0)
  const [files, setFiles] = useState<string[]>([])
  const [bar, setBar] = useState<BarSession | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [treeEdit, setTreeEdit] = useState<TreeEdit | null>(null)
  const [treeEditError, setTreeEditError] = useState<string | null>(null)
  const [sidebarView, setSidebarView] = useState<SidebarView>('explorer')
  const [searchRequest, setSearchRequest] = useState<(SearchFocusRequest & { id: number }) | null>(
    null
  )
  const [dragging, setDragging] = useState<TabDrag | null>(null)
  const [revealFocus, setRevealFocus] = useState<{ tick: number; path: string } | null>(null)
  // Markdown and SVG tabs currently showing the rendered preview instead of the editor.
  const [previewPaths, setPreviewPaths] = useState<ReadonlySet<string>>(() => new Set())
  // The Changes view: which tab it shows, which rows are unchecked, the
  // commit message being written, the git command running, and the last
  // commit made here (for the Undo bar).
  const [changesTab, setChangesTab] = useState<ChangesTab>('changes')
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set())
  const [draft, setDraft] = useState<CommitDraft>({ summary: '', description: '' })
  const [gitBusy, setGitBusy] = useState<string | null>(null)
  const [lastCommit, setLastCommit] = useState<LastCommit | null>(null)
  const [commitFocusTick, setCommitFocusTick] = useState(0)
  // Branches for the command bar's `@` picker; null while they load.
  const [branches, setBranches] = useState<GitBranch[] | null>(null)

  // The root the workspace events should match. A ref because events can
  // arrive before React has re-rendered with the new root.
  const rootRef = useRef<string | null>(null)
  // One Monaco instance per editor group.
  const editorsRef = useRef(new Map<string, Editor>())
  const searchRef = useRef<SearchViewHandle>(null)
  const pendingRevealRef = useRef<{ path: string; match: SearchMatch } | null>(null)
  const restoringRef = useRef(false)

  const handleEditorReady = useCallback((groupId: string, editor: Editor | null) => {
    if (editor) editorsRef.current.set(groupId, editor)
    else editorsRef.current.delete(groupId)
  }, [])
  // The live preview editor a group is showing, if any, in place of its Monaco instance.
  const liveEditorsRef = useRef(new Map<string, LiveEditor>())
  const handleLiveReady = useCallback((groupId: string, editor: LiveEditor | null) => {
    if (editor) liveEditorsRef.current.set(groupId, editor)
    else liveEditorsRef.current.delete(groupId)
  }, [])

  const dirtyKey = useSyncExternalStore(buffers.subscribe, buffers.dirtyKey)
  const dirty = useMemo(() => new Set(dirtyKey ? dirtyKey.split('\n') : []), [dirtyKey])
  const conflictKey = useSyncExternalStore(buffers.subscribe, buffers.conflictKey)
  const conflicts = useMemo(
    () => new Set(conflictKey ? conflictKey.split('\n') : []),
    [conflictKey]
  )
  const git = useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.git)

  const groupIds = useMemo(() => groupOrder(layout.root), [layout.root])
  // Plain property reads so the React compiler can see these are derived state.
  const activePath = layout.groups[layout.activeGroup]?.active ?? null
  const activeModel = activePath ? buffers.get(activePath) : null
  const openPaths = useMemo(() => allOpenPaths(layout), [layout])

  const activeEditor = useCallback(
    (): Editor | null => editorsRef.current.get(layout.activeGroup) ?? null,
    [layout.activeGroup]
  )
  const activeLiveEditor = useCallback(
    (): LiveEditor | null => liveEditorsRef.current.get(layout.activeGroup) ?? null,
    [layout.activeGroup]
  )
  /** Focus whichever editor the active group is showing. */
  const focusActiveEditor = useCallback(() => {
    const live = activeLiveEditor()
    if (live) live.view.focus()
    else activeEditor()?.focus()
  }, [activeEditor, activeLiveEditor])

  // Apply the theme to Monaco and to the surrounding chrome. Themes load on
  // demand, so this waits for the bridge before recoloring.
  useEffect(() => {
    if (!runtime) return
    const id = THEMES.some((theme) => theme.id === themeId) ? themeId : DEFAULT_THEME
    let cancelled = false
    runtime.bridge.useTheme(id).then(
      () => {
        if (cancelled) return
        applyChromeTheme(runtime.highlighter.getTheme(id))
        saveSetting('theme', id)
      },
      (error) => setNotice(`Theme failed to load: ${errorMessage(error)}`)
    )
    return () => {
      cancelled = true
    }
  }, [runtime, themeId])

  useEffect(() => {
    saveSetting('sidebar', sidebarVisible ? 'visible' : 'hidden')
  }, [sidebarVisible])

  useEffect(() => {
    saveSetting('sidebarWidth', String(sidebarWidth))
  }, [sidebarWidth])

  useEffect(() => {
    window.api.getSettings().then(setSettings, () => {})
    return window.api.onSettingsChanged(setSettings)
  }, [])

  useEffect(() => {
    settingsRef.current = settings
  }, [settings])

  const changeSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((current) => ({ ...current, ...patch }))
    window.api
      .updateSettings(patch)
      .then(setSettings, (error) => setNotice(`Settings not saved: ${errorMessage(error)}`))
  }, [])

  const indentationFor = useCallback(
    (): { tabSize: number; insertSpaces: boolean; detect: boolean } => ({
      tabSize: settingsRef.current.tabSize,
      insertSpaces: settingsRef.current.insertSpaces,
      detect: settingsRef.current.detectIndentation
    }),
    []
  )

  const resizeSidebar = useCallback((width: number) => {
    setSidebarWidth(Math.round(Math.max(160, Math.min(640, width))))
  }, [])

  // Remember the split layout and open tabs per folder.
  useEffect(() => {
    if (!root || restoringRef.current) return
    const timer = window.setTimeout(() => {
      saveSetting(
        `layout:${root}`,
        JSON.stringify(
          serializeLayout(withoutPaths(layout, isVirtual), (path) => toRelative(root, path))
        )
      )
    }, 300)
    return () => window.clearTimeout(timer)
  }, [layout, root])

  const ensureBuffer = useCallback(
    async (path: string): Promise<boolean> => {
      if (buffers.get(path)) return true
      try {
        buffers.open(path, await window.api.readFile(path), indentationFor())
        return true
      } catch (error) {
        setNotice(`${basename(path)}: ${errorMessage(error)}`)
        return false
      }
    },
    [indentationFor]
  )

  // Bring back the layout saved for this folder, dropping files that no longer open.
  const restoreLayout = useCallback(
    async (folder: string): Promise<Layout | null> => {
      const raw = loadSetting(`layout:${folder}`)
      if (!raw) return null
      try {
        const saved = deserializeLayout(
          JSON.parse(raw),
          (rel) => `${folder}/${rel}`,
          () => true
        )
        if (!saved) return null
        const failed = new Set<string>()
        await Promise.all(
          allOpenPaths(saved).map(async (path) => {
            try {
              if (viewerKind(path)) {
                if ((await window.api.inspectPath(path)) !== 'file') failed.add(path)
              } else if (!buffers.get(path)) {
                buffers.open(path, await window.api.readFile(path), indentationFor())
              }
            } catch {
              failed.add(path)
            }
          })
        )
        return withoutPaths(saved, (path) => failed.has(path))
      } catch {
        return null
      }
    },
    [indentationFor]
  )

  const openFolder = useCallback(
    async (path?: string) => {
      const unsaved = buffers.dirtyPaths().length
      if (unsaved > 0 && !window.api.confirmDiscard(unsaved)) return
      try {
        const result = await window.api.openFolder(path)
        if (!result) return
        rootRef.current = result.root
        restoringRef.current = true
        buffers.disposeAll()
        fuzzysort.cleanup()
        setLayout(initialLayout())
        setRecent([])
        setClosedTabs([])
        setFiles([])
        workspaceStore.reset()
        setExcluded(new Set())
        setDraft({ summary: '', description: '' })
        setLastCommit(null)
        setBranches(null)
        setNotice(null)
        setRoot(result.root)
        setEntries(result.entries)
        setTreeKey((key) => key + 1)
        const restored = await restoreLayout(result.root)
        if (rootRef.current === result.root) {
          if (restored) setLayout(restored)
          restoringRef.current = false
          setLayout((current) => current) // let the persist effect run with the final layout
        }
      } catch (error) {
        restoringRef.current = false
        setNotice(
          path ? `Couldn't reopen ${basename(path)}: ${errorMessage(error)}` : errorMessage(error)
        )
      }
    },
    [restoreLayout]
  )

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
          workspaceStore.setGit(new GitDecorations(event.state))
          // Unchecked rows stay unchecked across refreshes; rows that are
          // gone are forgotten.
          setExcluded((current) => {
            if (current.size === 0) return current
            const present = new Set(event.state.changes.map((change) => change.path))
            const next = new Set([...current].filter((path) => present.has(path)))
            return next.size === current.size ? current : next
          })
        } else if (event.type === 'changed') {
          workspaceStore.bumpDirs(event.dirs)
          if (event.dirs.includes(event.root)) {
            window.api.readDir(event.root).then(setEntries, () => {})
          }
        }
      }),
    []
  )

  // Files changed on disk: reload clean buffers silently, flag dirty ones.
  // Viewers (images, PDFs) subscribe to the version bump and reload.
  useEffect(
    () =>
      window.api.onWorkspaceEvent((event) => {
        if (event.type !== 'files-changed' || event.root !== rootRef.current) return
        workspaceStore.bumpFiles(event.paths)
        for (const path of event.paths) {
          if (!buffers.get(path)) continue
          window.api.readFile(path).then(
            (content) => {
              if (buffers.matchesSaved(path, content)) return
              if (buffers.isDirty(path)) buffers.markConflict(path)
              else buffers.replaceFromDisk(path, content)
            },
            () => buffers.markConflict(path)
          )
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

  // Images and PDFs open as viewer tabs with no buffer behind them.
  const openFile = useCallback(
    async (path: string, groupId?: string) => {
      setNotice(null)
      if (!viewerKind(path) && !(await ensureBuffer(path))) return
      setLayout((current) => openInGroup(current, groupId ?? current.activeGroup, path))
      setRecent((list) => [path, ...list.filter((candidate) => candidate !== path)].slice(0, 50))
    },
    [ensureBuffer]
  )

  const revealMatch = useCallback(
    (match: SearchMatch) => {
      const live = activeLiveEditor()
      if (live) {
        live.reveal(match.line, match.column, match.length)
        return
      }
      const editor = activeEditor()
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
    },
    [activeEditor, activeLiveEditor]
  )

  // A search result was clicked: open the file, then select the match once
  // the editor shows that file (the effect below handles the async case).
  const openMatch = useCallback(
    async (relativePath: string, match: SearchMatch) => {
      const path = root ? `${root}/${relativePath}` : relativePath
      const current = activeEditor()?.getModel()?.uri.toString()
      if (current === monaco.Uri.file(path).toString()) {
        revealMatch(match)
        return
      }
      pendingRevealRef.current = { path, match }
      await openFile(path)
    },
    [root, openFile, revealMatch, activeEditor]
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
        applyMinimalEdit(model, text, updated)
        try {
          await window.api.writeFile(path, updated)
          buffers.markSaved(path, updated)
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
  // root; files open as a tab. A file from elsewhere opens as a loose tab
  // when a folder is already open, and brings its folder along when none is.
  const openPath = useCallback(
    async (path: string) => {
      const kind = await window.api.inspectPath(path)
      if (kind === 'directory') {
        await openFolder(path)
      } else if (kind === 'file') {
        if (!rootRef.current) {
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

  // Open what this window was made for (main says: a folder from the last
  // session, a path from the OS, or nothing) without waiting for Monaco's
  // runtime: the tree needs neither Monaco nor Shiki. The ref guards the dev
  // double-mount.
  // Bring back what was unsaved at the last quit: untitled buffers and edits
  // to files, each as a dirty tab over the current disk contents.
  const backedUpRef = useRef(new Set<string>())
  const restoreBackups = useCallback(async () => {
    let backups: Backup[]
    try {
      backups = await window.api.listBackups()
    } catch {
      return
    }
    const restored: string[] = []
    for (const backup of backups) {
      let base = ''
      if (!isUntitled(backup.path)) {
        try {
          base = await window.api.readFile(backup.path)
        } catch {
          // Deleted or unreadable since: the text still comes back, over an
          // empty base, so nothing is lost.
        }
      }
      buffers.restore(backup.path, backup.content, base, indentationFor())
      if (buffers.isDirty(backup.path)) {
        backedUpRef.current.add(backup.path)
        restored.push(backup.path)
      } else {
        // The disk caught up (saved elsewhere): nothing to restore, drop it.
        void window.api.deleteBackup(backup.path)
      }
    }
    if (!restored.length) return
    setLayout((current) =>
      restored.reduce(
        (layout, path) =>
          allOpenPaths(layout).includes(path)
            ? layout
            : openInGroup(layout, layout.activeGroup, path),
        current
      )
    )
    setNotice(
      restored.length === 1
        ? 'Restored 1 unsaved file'
        : `Restored ${restored.length} unsaved files`
    )
  }, [indentationFor])

  const bootedRef = useRef(false)
  const restoredRef = useRef(false)
  useEffect(() => {
    if (bootedRef.current) return
    bootedRef.current = true
    Promise.all([window.api.getInitialPath(), window.api.launchedFromCli()]).then(
      async ([initial, fromCli]) => {
        // Started by the `hypertext` command: it says what to open, so show
        // nothing first. Backups come back after its request.
        if (!fromCli) {
          if (initial) await openPath(initial)
          restoredRef.current = true
          await restoreBackups()
        }
        window.api.rendererReady()
      }
    )
  }, [openPath, restoreBackups])

  // `--wait` in the command line finishes when the tabs it opened close.
  useEffect(() => {
    window.api.reportOpenPaths(openPaths)
  }, [openPaths])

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

  // Close a tab in one group. The buffer goes away only when no group has it.
  const closeTab = useCallback(
    (path: string, groupId?: string) => {
      const gid = groupId ?? layout.activeGroup
      const lastHolder = groupsHolding(layout, path).length <= 1
      if (lastHolder && buffers.isDirty(path) && !window.api.confirmDiscard(1)) return
      setLayout(closeInGroup(layout, gid, path))
      if (lastHolder) {
        buffers.close(path)
        // Diff and commit tabs are cheap to reopen from the Changes view, so
        // they stay out of Reopen Closed Tab.
        if (diffTarget(path) === null && !commitTarget(path)) {
          setClosedTabs((stack) =>
            [...stack.filter((candidate) => candidate !== path), path].slice(-20)
          )
        }
        setPreviewPaths((current) => {
          if (!current.has(path)) return current
          const next = new Set(current)
          next.delete(path)
          return next
        })
      }
    },
    [layout]
  )

  // Close several tabs in one group, asking once about unsaved buffers that
  // no other group still shows.
  const closeTabs = useCallback(
    (paths: string[], groupId: string) => {
      const lastHolders = paths.filter((path) => groupsHolding(layout, path).length <= 1)
      const dirtyCount = lastHolders.filter((path) => buffers.isDirty(path)).length
      if (dirtyCount > 0 && !window.api.confirmDiscard(dirtyCount)) return
      let next = layout
      for (const path of paths) next = closeInGroup(next, groupId, path)
      setLayout(next)
      for (const path of lastHolders) buffers.close(path)
      setClosedTabs((stack) =>
        [...stack.filter((c) => !lastHolders.includes(c)), ...lastHolders].slice(-20)
      )
    },
    [layout]
  )

  useEffect(
    () =>
      window.api.onTabAction(({ action, path, groupId }) => {
        const group = layout.groups[groupId]
        if (!group) return
        const index = group.paths.indexOf(path)
        switch (action) {
          case 'close':
            closeTab(path, groupId)
            break
          case 'close-others':
            closeTabs(
              group.paths.filter((candidate) => candidate !== path),
              groupId
            )
            break
          case 'close-right':
            closeTabs(group.paths.slice(index + 1), groupId)
            break
          case 'close-all':
            closeTabs([...group.paths], groupId)
            break
        }
      }),
    [layout, closeTab, closeTabs]
  )

  const cycleTab = useCallback(
    (delta: 1 | -1) => {
      const group = layout.groups[layout.activeGroup]
      if (!group?.active || group.paths.length < 2) return
      const index = group.paths.indexOf(group.active)
      const next = group.paths[(index + delta + group.paths.length) % group.paths.length]
      setLayout(activateInGroup(layout, group.id, next))
    },
    [layout]
  )

  const setActiveGroup = useCallback((groupId: string) => {
    setLayout((current) =>
      current.activeGroup === groupId || !current.groups[groupId]
        ? current
        : { ...current, activeGroup: groupId }
    )
  }, [])

  // Split the active group, duplicating its file into the new group.
  const splitActive = useCallback(
    (side: Side) => {
      if (!activePath) return
      setLayout((current) => splitGroup(current, current.activeGroup, side, activePath))
    },
    [activePath]
  )

  // Move focus to the nearest group in a direction, measured on screen.
  const focusGroup = useCallback(
    (side: Side) => {
      const current = document.querySelector<HTMLElement>(`[data-group="${layout.activeGroup}"]`)
      if (!current) return
      const from = current.getBoundingClientRect()
      let best: { id: string; distance: number } | null = null
      for (const id of groupIds) {
        if (id === layout.activeGroup) continue
        const element = document.querySelector<HTMLElement>(`[data-group="${id}"]`)
        if (!element) continue
        const rect = element.getBoundingClientRect()
        const overlapsX = rect.right > from.left + 1 && rect.left < from.right - 1
        const overlapsY = rect.bottom > from.top + 1 && rect.top < from.bottom - 1
        let distance = Infinity
        if (side === 'right' && rect.left >= from.right - 1 && overlapsY)
          distance = rect.left - from.right
        if (side === 'left' && rect.right <= from.left + 1 && overlapsY)
          distance = from.left - rect.right
        if (side === 'bottom' && rect.top >= from.bottom - 1 && overlapsX)
          distance = rect.top - from.bottom
        if (side === 'top' && rect.bottom <= from.top + 1 && overlapsX)
          distance = from.top - rect.bottom
        if (distance < (best?.distance ?? Infinity)) best = { id, distance }
      }
      if (!best) return
      setActiveGroup(best.id)
      const live = liveEditorsRef.current.get(best.id)
      if (live) live.view.focus()
      else editorsRef.current.get(best.id)?.focus()
    },
    [layout.activeGroup, groupIds, setActiveGroup]
  )

  // A dragged tab dropped on a group: the middle moves it there, an edge
  // splits that group with it.
  const dropOnZone = useCallback(
    (targetId: string, zone: DropZone) => {
      const drag = dragging
      setDragging(null)
      if (!drag) return
      if (zone === 'center') {
        if (drag.groupId !== targetId)
          setLayout((current) => moveTab(current, drag.path, drag.groupId, targetId))
        return
      }
      setLayout((current) => {
        const source = current.groups[drag.groupId]
        if (drag.groupId === targetId && source && source.paths.length === 1) return current
        return splitGroup(current, targetId, zone, drag.path, drag.groupId)
      })
    },
    [dragging]
  )

  const dropOnStrip = useCallback(
    (targetId: string, index: number) => {
      const drag = dragging
      setDragging(null)
      if (!drag) return
      setLayout((current) => moveTab(current, drag.path, drag.groupId, targetId, index))
    },
    [dragging]
  )

  const resizeSplit = useCallback((splitId: string, sizes: number[]) => {
    setLayout((current) => setSplitSizes(current, splitId, sizes))
  }, [])

  // Cmd+N: an empty buffer that exists only in memory until Save As names it.
  // Named "Untitled", then "Untitled 2", "Untitled 3", reusing a number once
  // that tab closes.
  const newUntitled = useCallback(
    (content?: string): string => {
      const taken = new Set(openPaths.filter(isUntitled).map(displayName))
      let name = 'Untitled'
      for (let n = 2; taken.has(name); n++) name = `Untitled ${n}`
      const path = `${UNTITLED_SCHEME}${name}`
      buffers.open(path, content ?? '', indentationFor())
      setLayout((current) => openInGroup(current, current.activeGroup, path))
      setNotice(null)
      return path
    },
    [openPaths, indentationFor]
  )

  // Save As for any buffer. The tab moves to the chosen path and, for a file
  // inside the folder, the watcher will show it in the tree.
  const saveAs = useCallback(
    async (path: string) => {
      const model = buffers.get(path)
      if (!model) return
      const content = model.getValue()
      const suggested = isUntitled(path) ? `${displayName(path)}.txt` : basename(path)
      const defaultPath = root ? `${root}/${suggested}` : suggested
      let target: string | null
      try {
        target = await window.api.saveAs(defaultPath, content)
      } catch (error) {
        setNotice(`Save failed: ${fsErrorMessage(error)}`)
        return
      }
      if (!target) return
      if (target !== path) {
        buffers.close(path)
        buffers.open(target, content, indentationFor())
        const remap = (candidate: string): string => (candidate === path ? target : candidate)
        setLayout((current) => remapPaths(current, remap))
        setClosedTabs((stack) => stack.map(remap))
      }
      buffers.markSaved(target, content)
      setRecent((list) =>
        [target, ...list.filter((candidate) => candidate !== target)].slice(0, 50)
      )
      setNotice(`Saved ${basename(target)}`)
      window.setTimeout(
        () => setNotice((current) => (current?.startsWith('Saved ') ? null : current)),
        1500
      )
    },
    [root, indentationFor]
  )

  // Trim trailing whitespace and add a final newline when the settings ask
  // for it, as edits on the model so they are undoable and the buffer stays
  // in sync with what hits the disk.
  const applySaveTransforms = useCallback((model: monaco.editor.ITextModel) => {
    const { trimTrailingWhitespace, insertFinalNewline } = settingsRef.current
    const edits: monaco.editor.IIdentifiedSingleEditOperation[] = []
    if (trimTrailingWhitespace) {
      for (let line = 1; line <= model.getLineCount(); line++) {
        const text = model.getLineContent(line)
        const trimmed = text.trimEnd()
        if (trimmed.length !== text.length) {
          edits.push({
            range: new monaco.Range(line, trimmed.length + 1, line, text.length + 1),
            text: ''
          })
        }
      }
    }
    if (insertFinalNewline) {
      const last = model.getLineCount()
      if (model.getLineContent(last).length > 0) {
        const column = model.getLineMaxColumn(last)
        edits.push({ range: new monaco.Range(last, column, last, column), text: model.getEOL() })
      }
    }
    if (edits.length) model.pushEditOperations([], edits, () => null)
  }, [])

  // Format Document: Monaco's own action when a group shows the file, so its
  // minimal edits keep the cursor put; the provider directly otherwise. The
  // provider reports skips and syntax errors through the status bar itself,
  // so a failed format never blocks a save.
  const formatDocument = useCallback(async (path: string) => {
    const model = buffers.get(path)
    if (!model || path === SETTINGS_PATH) return
    if (!canFormat(model)) {
      setNotice(`No formatter for ${displayName(path)}`)
      return
    }
    const editor = [...editorsRef.current.values()].find(
      (candidate) => candidate.getModel() === model
    )
    if (editor) {
      await editor.getAction('editor.action.formatDocument')?.run()
      return
    }
    try {
      const version = model.getVersionId()
      const outcome = await requestFormat(model, model.getOptions())
      if ('formatted' in outcome && model.getVersionId() === version) {
        applyMinimalEdit(model, model.getValue(), outcome.formatted)
      }
    } catch (error) {
      setNotice(`Format failed: ${errorMessage(error)}`)
    }
  }, [])

  useEffect(() => setFormatReporter(setNotice), [])

  // Save one file buffer (not untitled). Shared by Cmd+S and autosave; only
  // Cmd+S formats, so autosave never rewrites a file you are still typing in.
  const savePath = useCallback(
    async (path: string, { quiet = false, format = false } = {}) => {
      const model = buffers.get(path)
      if (!model || isVirtual(path)) return
      if (format && settingsRef.current.formatOnSave && canFormat(model)) await formatDocument(path)
      applySaveTransforms(model)
      try {
        const text = model.getValue()
        await window.api.writeFile(path, text)
        buffers.markSaved(path, text)
        if (!quiet) {
          setNotice(`Saved ${basename(path)}`)
          window.setTimeout(
            () => setNotice((current) => (current?.startsWith('Saved ') ? null : current)),
            1500
          )
        }
      } catch (error) {
        setNotice(`Save failed: ${errorMessage(error)}`)
      }
    },
    [applySaveTransforms, formatDocument]
  )

  const saveActive = useCallback(async () => {
    const model = activePath ? buffers.get(activePath) : null
    if (!activePath || !model) return
    if (isUntitled(activePath)) {
      await saveAs(activePath)
      return
    }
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
    await savePath(activePath, { format: true })
  }, [activePath, saveAs, savePath])

  // Autosave: after the configured quiet period, save dirty file buffers
  // that are not in conflict. Untitled buffers still need a name from you.
  useEffect(() => {
    if (settings.autosaveDelay <= 0) return
    const timers = new Map<string, number>()
    const unsubscribe = buffers.subscribe(() => {
      for (const path of buffers.dirtyPaths()) {
        if (isVirtual(path) || buffers.hasConflict(path)) continue
        if (timers.has(path)) window.clearTimeout(timers.get(path))
        timers.set(
          path,
          window.setTimeout(() => {
            timers.delete(path)
            if (buffers.isDirty(path) && !buffers.hasConflict(path))
              void savePath(path, { quiet: true })
          }, settings.autosaveDelay)
        )
      }
    })
    return () => {
      unsubscribe()
      for (const timer of timers.values()) window.clearTimeout(timer)
    }
  }, [settings.autosaveDelay, savePath])

  // Save when focus leaves: the window going to the background, focus moving
  // out of an editor (sidebar, command bar, tab strip), or a tab switch.
  const saveAllDirty = useCallback(() => {
    for (const path of buffers.dirtyPaths()) {
      if (isVirtual(path) || buffers.hasConflict(path)) continue
      void savePath(path, { quiet: true })
    }
  }, [savePath])

  useEffect(() => {
    if (!settings.autosaveOnFocusChange) return
    const onFocusOut = (event: FocusEvent): void => {
      const from = event.target instanceof Element ? event.target.closest('.monaco-editor') : null
      if (!from) return
      const to = event.relatedTarget instanceof Element ? event.relatedTarget : null
      if (to && from.contains(to)) return
      saveAllDirty()
    }
    window.addEventListener('blur', saveAllDirty)
    document.addEventListener('focusout', onFocusOut)
    return () => {
      window.removeEventListener('blur', saveAllDirty)
      document.removeEventListener('focusout', onFocusOut)
    }
  }, [settings.autosaveOnFocusChange, saveAllDirty])

  const focusSaveRef = useRef<string | null>(null)
  useEffect(() => {
    if (!settings.autosaveOnFocusChange) return
    // Only a change of tab counts, not the setting being switched on.
    if (focusSaveRef.current !== null && focusSaveRef.current !== activePath) saveAllDirty()
    focusSaveRef.current = activePath
  }, [activePath, settings.autosaveOnFocusChange, saveAllDirty])

  // Indentation shown in the status bar follows the active model's options.
  useEffect(() => {
    if (!activeModel) return
    const subscription = activeModel.onDidChangeOptions(() => setIndentVersion((v) => v + 1))
    return () => subscription.dispose()
  }, [activeModel])

  useEffect(
    () =>
      window.api.onIndentAction((action) => {
        const model = activeModel
        const editor = activeEditor()
        if (!model) return
        switch (action) {
          case 'spaces-2':
          case 'spaces-4':
          case 'spaces-8':
            model.updateOptions({
              insertSpaces: true,
              tabSize: Number(action.slice('spaces-'.length))
            })
            break
          case 'tabs':
            model.updateOptions({ insertSpaces: false })
            break
          case 'convert-to-spaces':
            void editor?.getAction('editor.action.indentationToSpaces')?.run()
            break
          case 'convert-to-tabs':
            void editor?.getAction('editor.action.indentationToTabs')?.run()
            break
          case 'detect':
            model.detectIndentation(settingsRef.current.insertSpaces, settingsRef.current.tabSize)
            break
        }
      }),
    [activeModel, activeEditor]
  )

  const openSettingsTab = useCallback(() => {
    setLayout((current) => openInGroup(current, current.activeGroup, SETTINGS_PATH))
  }, [])

  const openSettingsFile = useCallback(async () => {
    try {
      await openFile(await window.api.getSettingsPath())
    } catch (error) {
      setNotice(`Couldn't open settings file: ${errorMessage(error)}`)
    }
  }, [openFile])

  const gotoLine = useCallback(
    (line: number, column = 1) => {
      const live = activeLiveEditor()
      if (live) {
        live.reveal(line, column)
        return
      }
      const editor = activeEditor()
      const model = editor?.getModel()
      if (!editor || !model) return
      const target = Math.max(1, Math.min(line, model.getLineCount()))
      editor.revealLineInCenter(target)
      editor.setPosition({
        lineNumber: target,
        column: Math.max(1, Math.min(column, model.getLineMaxColumn(target)))
      })
      editor.focus()
    },
    [activeEditor, activeLiveEditor]
  )

  // A line and column requested for a file that is still opening (the
  // `hypertext file:12:3` command). Applied once its editor shows the model.
  const pendingPositionRef = useRef<{ path: string; line: number; column: number } | null>(null)
  useEffect(() => {
    const pending = pendingPositionRef.current
    if (!pending || activePath !== pending.path || !activeModel) return
    pendingPositionRef.current = null
    gotoLine(pending.line, pending.column)
  }, [activePath, activeModel, gotoLine])

  // The `hypertext` command: folders open (or are already open), files open
  // in this window even from another folder, a path that does not exist yet
  // becomes an empty buffer created on save, and piped text becomes an
  // untitled buffer. With no folder open at all, a file's folder opens first.
  useEffect(
    () =>
      window.api.onCliOpen(async (request) => {
        const opened: string[] = []
        let lastFile: string | null = null
        for (const item of request.paths) {
          if (item.kind === 'directory') {
            if (item.path !== rootRef.current) await openFolder(item.path)
            continue
          }
          if (!rootRef.current) await openFolder(dirname(item.path))
          if (item.kind === 'file') {
            await openFile(item.path)
          } else {
            buffers.open(item.path, '', indentationFor())
            setLayout((current) => openInGroup(current, current.activeGroup, item.path))
          }
          if (item.line !== undefined) {
            pendingPositionRef.current = {
              path: item.path,
              line: item.line,
              column: item.column ?? 1
            }
          }
          opened.push(item.path)
          lastFile = item.path
        }
        if (request.untitled !== null) opened.push(newUntitled(request.untitled))
        const reveal = lastFile
        if (request.reveal && reveal) {
          setSidebarVisible(true)
          setSidebarView('explorer')
          // After the open has settled: a fresh editor model takes focus in
          // the same commit, and the row must be the last to ask for it.
          window.setTimeout(() => {
            setRevealFocus((current) => ({ tick: (current?.tick ?? 0) + 1, path: reveal }))
          }, 0)
        }
        window.api.cliOpened(request.id, opened)
        if (!restoredRef.current) {
          restoredRef.current = true
          await restoreBackups()
        }
      }),
    [openFolder, openFile, newUntitled, indentationFor, restoreBackups]
  )

  // Other folders for the bar's `~` picker, refreshed each time it opens.
  const [recentFolders, setRecentFolders] = useState<RecentFolder[]>([])

  const openBar = useCallback(
    (query: string) => {
      void window.api
        .recentFolders()
        .then((folders) =>
          setRecentFolders(folders.filter((folder) => folder.path !== rootRef.current))
        )
      // Branches load fresh each time the picker opens; the current one first.
      setBranches(null)
      if (workspaceStore.git.repo) {
        window.api.gitBranches().then(
          (list) => setBranches([...list].sort((a, b) => Number(b.current) - Number(a.current))),
          (error) => {
            setBranches([])
            setNotice(ipcErrorMessage(error))
          }
        )
      } else {
        setBranches([])
      }
      const editor = activeEditor()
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
    },
    [activeEditor]
  )

  const closeBar = useCallback(() => {
    setBar(null)
    focusActiveEditor()
  }, [focusActiveEditor])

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
      setLayout((current) => withoutPaths(current, (open) => affected.includes(open)))
      setNotice(`Moved ${basename(path)} to the Trash`)
    },
    [openPaths]
  )

  const cancelTreeEdit = useCallback(() => {
    setTreeEdit(null)
    setTreeEditError(null)
  }, [])

  // Rename or move something on disk and follow it in every open tab,
  // keeping content and undo history. Shared by the inline rename and by
  // dropping a row onto a folder.
  const movePath = useCallback(
    async (from: string, to: string) => {
      const affected = openPaths.filter((open) => open === from || open.startsWith(from + '/'))
      if (affected.some((open) => buffers.isDirty(open))) {
        throw new Error('Save your changes first')
      }
      await window.api.renamePath(from, to)
      const mapping = new Map(affected.map((open) => [open, to + open.slice(from.length)]))
      for (const [oldPath, newPath] of mapping) {
        if (viewerKind(oldPath)) continue
        const content = buffers.get(oldPath)?.getValue() ?? ''
        buffers.close(oldPath)
        buffers.open(newPath, content, indentationFor())
      }
      const remap = (candidate: string): string => mapping.get(candidate) ?? candidate
      setLayout((current) => remapPaths(current, remap))
      setRecent((list) => list.map(remap))
      setClosedTabs((stack) => stack.map(remap))
      setPreviewPaths((current) => new Set([...current].map(remap)))
    },
    [openPaths, indentationFor]
  )

  const dropOnFolder = useCallback(
    async (from: string, toDir: string) => {
      try {
        await movePath(from, `${toDir}/${basename(from)}`)
        setNotice(
          `Moved ${basename(from)} to ${toRelative(rootRef.current, toDir) || basename(toDir)}`
        )
      } catch (error) {
        setNotice(`Move failed: ${fsErrorMessage(error)}`)
      }
    },
    [movePath]
  )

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
          await movePath(treeEdit.path, `${dirname(treeEdit.path)}/${name}`)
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
    [treeEdit, movePath, openFile]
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

  // Toggle Preview: the active Markdown or SVG tab shows the rendered page
  // or image instead of the editor, and back. Coming back refocuses the editor
  // once it is visible again.
  const togglePreview = useCallback(() => {
    if (!activePath || !previewKind(activePath)) return
    const path = activePath
    const showing = previewPaths.has(path)
    setPreviewPaths((current) => {
      const next = new Set(current)
      if (showing) next.delete(path)
      else next.add(path)
      return next
    })
    if (showing) window.setTimeout(focusActiveEditor, 0)
  }, [activePath, previewPaths, focusActiveEditor])

  // Toggle Live Preview: every Markdown tab switches between the source
  // editor and live preview. It is a setting, so the choice sticks.
  const toggleLivePreview = useCallback(() => {
    changeSettings({ markdownLivePreview: !settings.markdownLivePreview })
    window.setTimeout(focusActiveEditor, 0)
  }, [changeSettings, settings.markdownLivePreview, focusActiveEditor])

  // --- Git ---------------------------------------------------------------

  /** A tab with no buffer: a diff, a commit page. */
  const openVirtual = useCallback((path: string) => {
    setNotice(null)
    setLayout((current) => openInGroup(current, current.activeGroup, path))
  }, [])

  const openDiffTab = useCallback(
    (relativePath: string) => openVirtual(diffPath(relativePath)),
    [openVirtual]
  )

  const openCommitTab = useCallback(
    (commit: GitCommit) => openVirtual(commitPath(commit.sha, commit.summary)),
    [openVirtual]
  )

  const showChanges = useCallback(
    (tab: ChangesTab) => {
      if (!git.repo) {
        setNotice('This folder is not a git repository.')
        return
      }
      setSidebarVisible(true)
      setSidebarView('changes')
      setChangesTab(tab)
    },
    [git.repo]
  )

  // The Changes view is hidden outside a repository: its icon goes, and if
  // it was showing when the folder changed, the tree takes its place.
  const shownSidebarView: SidebarView =
    sidebarView === 'changes' && !git.repo ? 'explorer' : sidebarView

  /** Run one git command with the sync button and status bar showing what is happening. */
  const runGitOp = useCallback(
    async (label: string, work: () => Promise<string | null>): Promise<boolean> => {
      if (gitBusy) return false
      setGitBusy(label)
      setNotice(label)
      try {
        const message = await work()
        setNotice(message)
        return true
      } catch (error) {
        setNotice(ipcErrorMessage(error))
        return false
      } finally {
        setGitBusy(null)
      }
    },
    [gitBusy]
  )

  const commitChanges = useCallback(async () => {
    const summary = draft.summary.trim()
    const included = git.changes.filter((change) => !excluded.has(change.path))
    if (!summary || included.length === 0) return
    const paths = included.flatMap((change) =>
      change.oldPath ? [change.path, change.oldPath] : [change.path]
    )
    const message = draft.description.trim()
      ? `${summary}\n\n${draft.description.trim()}\n`
      : `${summary}\n`
    await runGitOp('Committing…', async () => {
      const sha = await window.api.gitCommit(message, paths)
      setLastCommit({ sha, summary, at: Date.now() })
      setDraft({ summary: '', description: '' })
      setExcluded(new Set())
      return `Committed ${included.length} ${included.length === 1 ? 'file' : 'files'}`
    })
  }, [draft, git.changes, excluded, runGitOp])

  const undoCommit = useCallback(async () => {
    await runGitOp('Undoing commit…', async () => {
      const message = await window.api.gitUndoCommit()
      const [summary = '', ...rest] = message.split('\n')
      setDraft({ summary, description: rest.join('\n').trim() })
      setLastCommit(null)
      showChanges('changes')
      return 'Undid the last commit. Its changes are back in the list.'
    })
  }, [runGitOp, showChanges])

  const pushChanges = useCallback(
    () => runGitOp('Pushing…', async () => (await window.api.gitPush()).message),
    [runGitOp]
  )
  const pullChanges = useCallback(
    () => runGitOp('Pulling…', async () => (await window.api.gitPull()).message),
    [runGitOp]
  )
  const fetchChanges = useCallback(
    () => runGitOp('Fetching…', async () => (await window.api.gitFetch()).message),
    [runGitOp]
  )

  /** The sync button: publish, pull, push, or fetch, whichever the branch needs. */
  const syncChanges = useCallback(() => {
    switch (syncActionFor(git)) {
      case 'publish':
      case 'push':
        void pushChanges()
        break
      case 'pull':
        void pullChanges()
        break
      case 'fetch':
        void fetchChanges()
        break
      default:
        setNotice('No remote is configured. Add one with git remote add, then push.')
    }
  }, [git, pushChanges, pullChanges, fetchChanges])

  const discardChanges = useCallback(async (changes: GitChange[]) => {
    if (changes.length === 0) return
    // A diff tab of a discarded file keeps working (it shows no changes),
    // but a buffer holding its old text would look dirty against the
    // restored disk copy, so those reload like any file changed on disk.
    try {
      const done = await window.api.gitDiscard(changes)
      if (!done) return
      setNotice(
        changes.length === 1
          ? `Discarded changes to ${basename(changes[0].path)}`
          : `Discarded changes to ${changes.length} files`
      )
    } catch (error) {
      setNotice(ipcErrorMessage(error))
    }
  }, [])

  const checkoutBranch = useCallback(
    (name: string) => {
      void runGitOp(`Switching to ${name}…`, async () => {
        await window.api.gitCheckout(name)
        return `On ${name}`
      })
    },
    [runGitOp]
  )

  const createBranch = useCallback(
    (name: string) => {
      void runGitOp(`Creating ${name}…`, async () => {
        await window.api.gitCreateBranch(name)
        return `Created and switched to ${name}`
      })
    },
    [runGitOp]
  )

  /** Open the repository, a commit, or a new pull request on the code host. */
  const openRemote = useCallback(
    async (target: { kind: 'repo' } | { kind: 'commit'; sha: string } | { kind: 'pr' }) => {
      if (!git.repo) {
        setNotice('This folder is not a git repository')
        return
      }
      try {
        const info = await window.api.gitRemoteInfo()
        if (!info.url) {
          setNotice(
            info.name
              ? `The ${info.name} remote is not a web address the app knows how to open`
              : 'No remote is configured for this repository'
          )
          return
        }
        const gitlab = info.host?.includes('gitlab')
        let url = info.url
        if (target.kind === 'commit')
          url = `${info.url}/${gitlab ? '-/commit' : 'commit'}/${target.sha}`
        if (target.kind === 'pr') {
          if (!git.branch || git.detached) {
            setNotice('Switch to a branch first')
            return
          }
          if (!git.upstream) {
            setNotice('Publish the branch first, then create the pull request')
            return
          }
          const branch = encodeURIComponent(git.branch)
          url = gitlab
            ? `${info.url}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${branch}`
            : `${info.url}/compare/${branch}?expand=1`
        }
        window.open(url)
      } catch (error) {
        setNotice(ipcErrorMessage(error))
      }
    },
    [git]
  )

  // From a file, its diff; from a diff, its file.
  const diffActiveFile = useCallback(() => {
    if (!activePath) return
    const diffed = diffTarget(activePath)
    if (diffed !== null) {
      if (root) void openFile(`${root}/${diffed}`)
      return
    }
    if (!git.repo) {
      setNotice('This folder is not a git repository')
      return
    }
    if (isVirtual(activePath) || !isInside(root, activePath)) return
    openDiffTab(toRelative(root, activePath))
  }, [activePath, root, git.repo, openFile, openDiffTab])

  useEffect(
    () =>
      window.api.onChangeAction(({ action, path }) => {
        const currentRoot = rootRef.current
        switch (action) {
          case 'open-diff':
            openDiffTab(path)
            break
          case 'open-file':
            if (currentRoot) void openFile(`${currentRoot}/${path}`)
            break
          case 'discard': {
            const change = workspaceStore.git.change(path)
            if (change) void discardChanges([change])
            break
          }
          case 'ignore':
            window.api.gitIgnore(path).then(
              () => setNotice(`Added ${path} to .gitignore`),
              (error) => setNotice(ipcErrorMessage(error))
            )
            break
        }
      }),
    [openDiffTab, openFile, discardChanges]
  )

  useEffect(
    () =>
      window.api.onCommitAction(({ action, sha }) => {
        switch (action) {
          case 'undo':
            void undoCommit()
            break
          case 'reset':
            void runGitOp(`Resetting to ${sha.slice(0, 7)}…`, async () => {
              const done = await window.api.gitResetToCommit(sha)
              return done ? `Reset to ${sha.slice(0, 7)}. Later changes are in the list.` : null
            })
            break
          case 'view-online':
            void openRemote({ kind: 'commit', sha })
            break
          case 'copy-sha':
            void navigator.clipboard.writeText(sha)
            break
        }
      }),
    [undoCommit, runGitOp, openRemote]
  )

  // Every command, whether it came from a menu accelerator or the palette.
  const runCommand = useCallback(
    (id: CommandId) => {
      switch (id) {
        case 'show-changes':
          showChanges('changes')
          break
        case 'show-history':
          showChanges('history')
          break
        case 'diff-active-file':
          diffActiveFile()
          break
        case 'git-commit':
          showChanges('changes')
          setCommitFocusTick((tick) => tick + 1)
          break
        case 'undo-commit':
          if (git.repo && !git.unborn) void undoCommit()
          else setNotice('Nothing to undo')
          break
        case 'git-push':
          void pushChanges()
          break
        case 'git-pull':
          void pullChanges()
          break
        case 'git-fetch':
          void fetchChanges()
          break
        case 'switch-branch':
          openBar('@')
          break
        case 'new-branch':
          openBar('@')
          break
        case 'open-on-github':
          void openRemote({ kind: 'repo' })
          break
        case 'create-pull-request':
          void openRemote({ kind: 'pr' })
          break
        case 'new-untitled':
          newUntitled()
          break
        case 'open-folder':
          void openFolder()
          break
        case 'open-file':
          void window.api.openFileDialog().then((path) => {
            if (path) void openFile(path)
          })
          break
        case 'save-as':
          if (activePath) void saveAs(activePath)
          break
        case 'save':
          void saveActive()
          break
        case 'format-document':
          if (activePath) void formatDocument(activePath)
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
          if (path === SETTINGS_PATH) openVirtual(path)
          else void openFile(path)
          break
        }
        case 'next-tab':
          cycleTab(1)
          break
        case 'previous-tab':
          cycleTab(-1)
          break
        case 'split-right':
          splitActive('right')
          break
        case 'split-down':
          splitActive('bottom')
          break
        case 'focus-group-left':
          focusGroup('left')
          break
        case 'focus-group-right':
          focusGroup('right')
          break
        case 'focus-group-up':
          focusGroup('top')
          break
        case 'focus-group-down':
          focusGroup('bottom')
          break
        case 'reveal-in-finder':
          if (activePath && !isUntitled(activePath)) window.api.revealInFinder(activePath)
          break
        case 'copy-path':
          if (activePath && !isUntitled(activePath)) void navigator.clipboard.writeText(activePath)
          break
        case 'copy-relative-path':
          if (activePath && !isUntitled(activePath))
            void navigator.clipboard.writeText(toRelative(root, activePath))
          break
        case 'toggle-sidebar':
          setSidebarVisible((visible) => !visible)
          break
        case 'show-explorer':
        case 'reveal-in-sidebar':
          setSidebarVisible(true)
          setSidebarView('explorer')
          if (activePath) {
            setRevealFocus((current) => ({ tick: (current?.tick ?? 0) + 1, path: activePath }))
          }
          break
        case 'find-in-files': {
          const editor = activeEditor()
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
        case 'recent-folders':
          openBar('~')
          break
        case 'new-window':
          void window.api.newWindow()
          break
        case 'open-folder-new-window':
          void window.api.openFolderInNewWindow()
          break
        case 'keyboard-shortcuts':
          setSheetOpen((open) => !open)
          break
        case 'toggle-preview':
          togglePreview()
          break
        case 'toggle-live-preview':
          toggleLivePreview()
          break
        case 'open-settings':
          openSettingsTab()
          break
        case 'install-cli':
          window.api
            .installCli()
            .then(setNotice, (error: unknown) =>
              setNotice(`Couldn't install the command: ${errorMessage(error)}`)
            )
          break
        case 'set-default-editor':
          window.api.setDefaultEditor().then(
            (message) => {
              if (message) setNotice(message)
            },
            (error: unknown) =>
              setNotice(`Couldn't make hypertext the default editor: ${errorMessage(error)}`)
          )
          break
      }
    },
    [
      openFolder,
      saveActive,
      saveAs,
      formatDocument,
      newUntitled,
      refresh,
      closeTab,
      cycleTab,
      splitActive,
      focusGroup,
      openFile,
      openVirtual,
      openBar,
      showSearch,
      openSettingsTab,
      togglePreview,
      toggleLivePreview,
      activeEditor,
      activePath,
      closedTabs,
      root,
      showChanges,
      diffActiveFile,
      undoCommit,
      pushChanges,
      pullChanges,
      fetchChanges,
      openRemote,
      git.repo,
      git.unborn
    ]
  )

  useEffect(() => window.api.onMenuAction(runCommand), [runCommand])

  // Cmd/Ctrl+B is handled here as well as by the menu. Inside Monaco's edit
  // surface Chromium treats it as the "bold" editing command and reports the
  // key handled, and the menu only sees keys the page leaves unhandled, so the
  // accelerator never fired while typing; preventDefault here also keeps the
  // menu from firing it twice. The Control-only shortcuts (Ctrl+R, Ctrl+Shift+G)
  // cannot live here: macOS never dispatches a DOM keydown for Control+letter,
  // so main dispatches them from before-input-event instead (see
  // CONTROL_ONLY_SHORTCUTS in src/main/index.ts).
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.shiftKey || event.altKey) return
      if (hasPrimaryModifier(event) && event.key.toLowerCase() === 'b') {
        event.preventDefault()
        runCommand('toggle-sidebar')
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [runCommand])

  // Cmd/Ctrl+1..9 jumps to a tab in the active group. Not a menu item.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!hasPrimaryModifier(event) || event.shiftKey || event.altKey) return
      if (!/^[1-9]$/.test(event.key)) return
      const group = layout.groups[layout.activeGroup]
      const path = group?.paths[Number(event.key) - 1]
      if (!path) return
      event.preventDefault()
      setLayout(activateInGroup(layout, group.id, path))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [layout])

  // Hot exit. Dirty buffers are mirrored to userData/backups shortly after
  // each change and dropped once clean or closed, so quitting (or crashing)
  // with unsaved work loses nothing and never asks. Main sends
  // `flush-backups` before the window closes for whatever is still pending.
  useEffect(() => {
    const timers = new Map<string, number>()
    const write = async (path: string): Promise<void> => {
      const model = buffers.get(path)
      if (!model || !buffers.isDirty(path)) return
      backedUpRef.current.add(path)
      await window.api.writeBackup(path, model.getValue())
    }
    const sync = (): void => {
      const dirty = new Set(buffers.dirtyPaths())
      for (const path of dirty) {
        if (timers.has(path)) continue
        timers.set(
          path,
          window.setTimeout(() => {
            timers.delete(path)
            void write(path)
          }, 500)
        )
      }
      for (const path of backedUpRef.current) {
        if (dirty.has(path)) continue
        backedUpRef.current.delete(path)
        void window.api.deleteBackup(path)
      }
    }
    const unsubscribe = buffers.subscribe(sync)
    const stop = window.api.onFlushBackups(() => {
      for (const timer of timers.values()) window.clearTimeout(timer)
      timers.clear()
      Promise.all(buffers.dirtyPaths().map(write)).finally(() => window.api.backupsFlushed())
    })
    return () => {
      unsubscribe()
      stop()
      for (const timer of timers.values()) window.clearTimeout(timer)
    }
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
      edit: treeEdit,
      editError: treeEditError,
      onEditSubmit: (name: string) => void submitTreeEdit(name),
      onEditCancel: cancelTreeEdit,
      revealPath:
        activePath && isInside(root, activePath) && !isVirtual(activePath) ? activePath : null,
      revealFocus
    }),
    [root, treeEdit, treeEditError, submitTreeEdit, cancelTreeEdit, activePath, revealFocus]
  )
  const recentRelative = useMemo(() => recent.map((path) => toRelative(root, path)), [recent, root])
  const appClass = ['app', isMac && 'is-mac', !sidebarVisible && 'sidebar-hidden']
    .filter(Boolean)
    .join(' ')
  const activeViewer = activePath ? viewerKind(activePath) : null
  const activeDiff = activePath ? diffTarget(activePath) : null
  const activeCommit = activePath ? commitTarget(activePath) : null
  const showEmpty =
    groupIds.length === 1 &&
    !activeModel &&
    activePath !== SETTINGS_PATH &&
    !activeViewer &&
    activeDiff === null &&
    !activeCommit
  const changesView = root ? (
    <ChangesView
      git={git}
      tab={changesTab}
      onTabChange={setChangesTab}
      excluded={excluded}
      onToggle={(path) =>
        setExcluded((current) => {
          const next = new Set(current)
          if (next.has(path)) next.delete(path)
          else next.add(path)
          return next
        })
      }
      onToggleAll={(include) =>
        setExcluded(include ? new Set() : new Set(git.changes.map((change) => change.path)))
      }
      draft={draft}
      onDraftChange={setDraft}
      onCommit={() => void commitChanges()}
      busy={gitBusy}
      lastCommit={lastCommit}
      onUndo={() => void undoCommit()}
      onSync={syncChanges}
      selected={activeDiff}
      onOpenDiff={openDiffTab}
      onChangeContextMenu={(change) =>
        window.api.showChangeMenu({
          path: change.path,
          status: change.status,
          oldPath: change.oldPath
        })
      }
      onSwitchBranch={() => openBar('@')}
      onOpenCommit={openCommitTab}
      onCommitContextMenu={(commit) =>
        window.api.showCommitMenu({
          sha: commit.sha,
          isHead: commit.sha === git.head,
          hasRemoteUrl: git.hasRemote
        })
      }
      focusTick={commitFocusTick}
    />
  ) : null

  return (
    <WorkspaceContext.Provider value={workspace}>
      <div
        className={appClass}
        style={{ '--sidebar-width': `${sidebarWidth}px` } as React.CSSProperties}
      >
        <header className="titlebar">
          <CommandBar
            root={root}
            session={bar}
            files={files}
            recent={recentRelative}
            folders={recentFolders}
            branches={branches}
            commands={paletteCommands}
            onOpen={() => openBar('')}
            onClose={closeBar}
            onOpenFile={(relative) => void openFile(root ? `${root}/${relative}` : relative)}
            onOpenFolder={(path, newWindow) =>
              void (newWindow ? window.api.newWindow(path) : openFolder(path))
            }
            onGotoLine={gotoLine}
            onCheckout={checkoutBranch}
            onCreateBranch={createBranch}
          />
        </header>
        {sidebarVisible && root && (
          <Sidebar
            root={root}
            repo={git.repo}
            onResize={resizeSidebar}
            view={shownSidebarView}
            onViewChange={setSidebarView}
            searchRef={searchRef}
            onOpenMatch={(relativePath, match) => void openMatch(relativePath, match)}
            onReplaceAll={replaceAll}
            entries={entries}
            treeKey={treeKey}
            activePath={activePath}
            dirty={dirty}
            onOpenFile={(path) => void openFile(path)}
            onMovePath={(from, toDir) => void dropOnFolder(from, toDir)}
            changes={changesView}
          />
        )}
        {sidebarVisible && !root && <aside className="sidebar" />}
        <main className="main">
          {fatal ? (
            <EmptyState title="The editor failed to load" detail={fatal} />
          ) : (
            <>
              <div className="layout">
                <LayoutView
                  node={layout.root}
                  onResize={resizeSplit}
                  renderGroup={(id) => {
                    const group = layout.groups[id]
                    if (!group) return null
                    const active = group.active
                    const model = active ? buffers.get(active) : null
                    const kind = active ? viewerKind(active) : null
                    let view: React.ReactNode = null
                    if (active === SETTINGS_PATH) {
                      view = (
                        <SettingsView
                          settings={settings}
                          onChange={changeSettings}
                          onOpenFile={() => void openSettingsFile()}
                        />
                      )
                    } else if (active && kind) {
                      view = <FileViewer key={active} path={active} kind={kind} />
                    } else if (active && root && diffTarget(active) !== null) {
                      const relative = diffTarget(active) ?? ''
                      view = (
                        <DiffView
                          key={active}
                          root={root}
                          relativePath={relative}
                          git={git}
                          model={buffers.get(`${root}/${relative}`)}
                          settings={settings}
                          themeId={themeId}
                          onOpenFile={() => void openFile(`${root}/${relative}`)}
                          onDiffStyleChange={(diffStyle) => changeSettings({ diffStyle })}
                        />
                      )
                    } else if (active && commitTarget(active)) {
                      view = (
                        <CommitView
                          key={active}
                          sha={commitTarget(active)?.sha ?? ''}
                          settings={settings}
                          themeId={themeId}
                          onOpenFile={(relative) => void openFile(`${root}/${relative}`)}
                        />
                      )
                    } else if (active && model && previewPaths.has(active)) {
                      view =
                        previewKind(active) === 'svg' ? (
                          <SvgPreview key={active} path={active} model={model} />
                        ) : (
                          <MarkdownView
                            key={active}
                            path={active}
                            model={model}
                            runtime={runtime}
                            themeId={themeId}
                            onOpenFile={(target) => void openFile(target)}
                          />
                        )
                    } else if (
                      active &&
                      model &&
                      settings.markdownLivePreview &&
                      isLiveMarkdown(active)
                    ) {
                      view = (
                        <LivePreview
                          key={active}
                          groupId={id}
                          path={active}
                          model={model}
                          settings={settings}
                          runtime={runtime}
                          themeId={themeId}
                          onOpenFile={(target) => void openFile(target)}
                          onReady={handleLiveReady}
                        />
                      )
                    }
                    // Holds the pane's background while a lazy view's code loads.
                    if (view)
                      view = <Suspense fallback={<div className="viewer" />}>{view}</Suspense>
                    return (
                      <EditorGroup
                        key={id}
                        group={group}
                        active={id === layout.activeGroup}
                        multiple={groupIds.length > 1}
                        model={model}
                        settings={settings}
                        view={view}
                        dirty={dirty}
                        conflicts={conflicts}
                        onActivate={() => setActiveGroup(id)}
                        onSelect={(path) =>
                          setLayout((current) => activateInGroup(current, id, path))
                        }
                        onClose={(path) => closeTab(path, id)}
                        onEditorReady={handleEditorReady}
                        dragging={dragging}
                        onDragStart={setDragging}
                        onDragEnd={() => setDragging(null)}
                        onDropTab={(index) => dropOnStrip(id, index)}
                        onDropZone={(zone) => dropOnZone(id, zone)}
                      />
                    )
                  }}
                />
              </div>
              {showEmpty &&
                (root ? (
                  <EmptyState
                    hints={[
                      { label: 'New File', accelerator: accelerator('new-untitled') },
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
                    hints={[
                      { label: 'Open Folder', accelerator: accelerator('open-folder') },
                      { label: 'New File', accelerator: accelerator('new-untitled') }
                    ]}
                  >
                    <button type="button" className="cta" onClick={() => void openFolder()}>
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
          language={
            activeModel
              ? languageDisplayName(activeModel.getLanguageId())
              : activeViewer === 'image'
                ? 'Image'
                : activeViewer === 'pdf'
                  ? 'PDF'
                  : activeDiff !== null
                    ? 'Diff'
                    : activeCommit
                      ? 'Commit'
                      : null
          }
          indent={
            activeModel && indentVersion >= 0
              ? {
                  insertSpaces: activeModel.getOptions().insertSpaces,
                  tabSize: activeModel.getOptions().tabSize
                }
              : null
          }
          previewMode={
            activePath && previewKind(activePath)
              ? previewPaths.has(activePath)
                ? 'preview'
                : 'editor'
              : null
          }
          onTogglePreview={togglePreview}
          livePreview={
            activePath && isLiveMarkdown(activePath) ? settings.markdownLivePreview : null
          }
          onToggleLivePreview={toggleLivePreview}
          notice={
            notice ??
            (activePath && conflicts.has(activePath)
              ? 'Changed on disk. Save to choose overwrite or reload.'
              : null)
          }
          themeId={themeId}
          themes={THEMES}
          onThemeChange={setThemeId}
          onSwitchBranch={() => openBar('@')}
        />
        {sheetOpen && <ShortcutsSheet onClose={() => setSheetOpen(false)} />}
      </div>
    </WorkspaceContext.Provider>
  )
}
