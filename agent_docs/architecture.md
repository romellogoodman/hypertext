# Architecture

hypertext is an Electron app built with electron-vite. There are three
JavaScript contexts, each with its own entry and tsconfig:

| Context  | Entry                       | tsconfig             | Runs with                     |
| -------- | --------------------------- | -------------------- | ----------------------------- |
| main     | `src/main/index.ts`         | `tsconfig.node.json` | Node, full OS access          |
| preload  | `src/preload/index.ts`      | `tsconfig.node.json` | Node, bridges to the renderer |
| renderer | `src/renderer/src/main.tsx` | `tsconfig.web.json`  | Chromium, no Node, React      |

`src/shared/types.ts` is included by both tsconfigs and holds the types every
side agrees on. It must stay free of runtime imports.

## Windows

Every window is one folder (or none) with its own `Workspace`. The
registry lives in `src/main/windows.ts`: `createWindow()` makes the
`BrowserWindow`, its Workspace (events go to that window only), and an
entry keyed by the WebContents id that records the root once the renderer
opens one, the `initialPath` the window was created for, and whether it is
waiting for the `hypertext` command. Every IPC handler looks its window up
by `event.sender`, so `src/main/fs.ts` keeps a root per window, git
handlers ask `repoRoot(sender)`, and search cancels are per sender. Git's
focus refresh goes to the focused window's Workspace, and a settings change
from one window is pushed to the others as `settings-changed`.

Routing (`openPathInWindow`): a folder goes to the window already showing
it, else an empty window, else a new one; a file goes to the window whose
folder contains it, else the focused window as a loose tab; with no window
at all a new window opens the file's folder around it. The `hypertext`
command uses the same rules through `windowForCli`. Open Folder (`⌘O`) and
a plain pick in Open Recent or the `~` picker still replace the current
window's folder; `⇧⌘N` New Window, File > Open Folder in New Window…, and
`⌘`-clicking a recent folder give it a window of its own. The menu sends
commands to the focused window, and New Window is the one command that
still works from the menu with every window closed.

`userData/open-windows.json` lists the roots open at the last quit, written
whenever a window opens a folder or closes (not while quitting, so the set
survives the windows closing one by one). A launch with no path reopens
every one; a launch with a path routes it and skips the session. The file
is missing on the first run after this arrived, where the newest recent
folder stands in for the old `lastFolder` key. Two windows may show the
same folder; each has its own tabs, and the layout saved per folder is
whichever closed last.

## Data flow

1. The renderer calls `window.api.*` (typed by `HypertextApi` in
   `src/shared/types.ts`).
2. `src/preload/index.ts` forwards each call over `ipcRenderer.invoke` to a
   channel of the same name.
3. `src/main/index.ts` registers the handlers in `registerIpc()` and delegates
   filesystem work to `src/main/fs.ts`.

The confirmation dialogs (`confirmDiscard`, `confirmOverwrite`,
`confirmReplace`) are synchronous (`ipcRenderer.sendSync`) so they can be
used from `beforeunload`, which cannot await, and so the renderer's flow
reads top to bottom. Everything else is `invoke` or a pushed event.

## Workspace events (main to renderer)

`src/main/workspace.ts` owns everything that keeps the renderer current after
a folder opens. `open-folder` returns the root listing immediately and then
starts the workspace, which pushes `workspace-event` messages
(`WorkspaceEvent` in `src/shared/types.ts`):

- `index`: every file under the root as relative paths, for Go to File. From
  `git ls-files --cached --others --exclude-standard` in a repo, otherwise a
  walk that honors every `.gitignore` it passes through. Capped at 100k
  entries.
- `changed`: absolute directories whose listing changed, from one recursive
  `fs.watch` on the root (FSEvents on macOS). Three separate debounces
  follow an event: tree and open-buffer updates after 200 ms, the full index
  rebuild after 1 s of quiet (so installs and builds coalesce), and git
  status after 750 ms. Events for
  `node_modules` and `.git` at any depth are dropped, as are paths matched
  by any `.gitignore` above them (`IgnoreTree`, loaded lazily per directory
  and invalidated when a `.gitignore` changes). `.git/HEAD`, `.git/index`,
  and `.git/refs` only trigger a git refresh. A `rename` event means the
  parent listing changed; a `change`, or a `rename` that lands on an existing
  file (an atomic save), means contents changed.
- `files-changed`: absolute paths whose contents changed or that vanished,
  for the open-buffer reload described below.
- `git`: the branch, HEAD, upstream, ahead/behind, whether a merge is in
  progress, when the last fetch was, every changed, untracked, or ignored
  path for the tree (`entries`), and one row per changed file for the
  Changes list (`changes`), all from one `git status --porcelain=v2` call
  (`status` in `src/main/git.ts`; `--ignored=matching` is about ten times
  cheaper than `--ignored` on large repos; untracked directories stay
  collapsed for the tree and are expanded with `ls-files` for the list).
  Refreshed after fs events, after every git command the app runs, and on
  window focus, skipped when nothing under `.git` changed since.
  `repo: false` when git is missing or the root is not a repo's top level.
  While a repo with a remote is open, main also runs `git fetch --prune`
  every ten minutes and on focus when the last one is older than five, so
  the counts stay honest; it never prompts and a failure is logged once.

The renderer compares each event's `root` against a ref (not React state) so
events that arrive before the re-render are still attributed correctly.
`git status` paths are relative with forward slashes; `toRelative()` in
`lib/workspaceContext.ts` converts tree paths to match.

Every command is declared once in `src/shared/commands.ts` with its label,
accelerator, and menu. `src/main/menu.ts` builds the File, Edit, View, Git, Go, and Help
menus from that list, so the shortcuts are OS accelerators. `App.tsx`'s
`runCommand` is the single switch that acts on a command id, whether it came
from a menu or the `>` palette. The only shortcut outside the list is
Cmd/Ctrl+1..9 for tabs, a window keydown listener in `App.tsx`. That
listener also dispatches Cmd/Ctrl+B itself, with `preventDefault` so the menu
does not fire it twice, because Chromium's edit surface reports it handled
("bold") and the menu only sees keys the page leaves unhandled. The
Control-only accelerators (Ctrl+R, Ctrl+Shift+G) cannot be handled in the page
at all: macOS consumes Control+letter as a Cocoa text-editing key binding
before Chromium dispatches a DOM keydown, so the page never sees them and the
native menu never fires them either. Main dispatches those from a
`before-input-event` handler (`CONTROL_ONLY_SHORTCUTS` in `index.ts`), upstream
of both, sending the same `menu-action` a menu click would. Synthesized keys
(Playwright, osascript) take a path that does dispatch a DOM keydown, so only a
physical press exercises this: an earlier renderer-only fix passed every probe
yet failed on a real keyboard. Monaco sees every key before the menu does, so an accelerator it binds never reaches a
command while the editor has focus; that is why Focus Group is Ctrl+Cmd+Arrow
and not Cmd+Alt+Arrow (Add Cursor Above/Below). Menu clicks send a
`menu-action` message to the renderer, which `App.tsx` subscribes to through
`window.api.onMenuAction`. Menu item ids are the command ids, which is how
`scripts/smoke.mjs` clicks them.

## Paths from outside

`open-file` (Dock drops, Finder's Open With), a plain launch with a path, and
a second launch while the app runs (`second-instance`) all go through
`openPathInWindow` in `src/main/windows.ts` (see "Windows") and reach the
chosen renderer's `openPath()` as `open-path`, or as that window's
`initial-path` when the window was made for it: a directory becomes the
root; a file opens as a tab, a loose one when it is outside the folder, and
with no folder open its parent folder opens first. Before the app is ready
the path waits in `pendingPath`. Drops onto the window are caught in the
capture phase of `drop` so Monaco's text-drop handling does not see them;
`webUtils.getPathForFile` in the preload turns the File into a path, and
`inspect-path` records a dropped file with `allowPath` so it opens without
switching folders.

## Files that change on disk

The workspace emits `files-changed` for `change` and `unlink` events. For
each open buffer, `App.tsx` reads the file and compares it with the text the
buffer last loaded or saved (`BufferStore.savedTextOf`), which is how our own
saves are recognized and ignored. A clean buffer is replaced as one undoable
edit (`replaceFromDisk`). A dirty one is marked as a conflict: warning glyph
on the tab, notice in the status bar, and `saveActive` asks overwrite, reload,
or cancel through the synchronous `confirm-overwrite` dialog.

## Context menu and file operations

Right-click in the tree calls `show-context-menu`; `src/main/contextMenu.ts`
builds a native menu for a file, a folder, or the root. Reveal, Open in
Terminal, and the Copy Path items finish in main. New File, New Folder,
Rename, Delete, and Find in Folder come back as a `context-action`, because
they need the tree or the tabs. New and Rename render an inline input row
(`TreeEdit` in `WorkspaceContext`, `TreeEditRow` in `FileTree.tsx`); the
renderer validates the name and calls `create-file`, `create-directory`, or
`rename-path`. Rename refuses while an affected buffer is dirty and otherwise
moves open tabs to their new paths. Delete calls `trash-path`, which confirms,
trashes (or offers a permanent delete where no Trash exists), and the renderer
closes affected tabs. `HYPERTEXT_AUTO_CONFIRM=1` makes every native
confirmation answer yes; only the smoke test sets it.

## Tabs, recent folders, Open File

Right-click on a tab calls `show-tab-menu`; `showTabMenu` in
`src/main/contextMenu.ts` builds Close, Close Others, Close to the Right,
Close All (sent back as `tab-action`, handled by `closeTabs` in `App.tsx`,
which asks once about unsaved buffers no other group shows) plus Reveal and
Copy Path, which finish in main. `src/main/recent.ts` keeps the last ten
folders in `userData/recent-folders.json`; `open-folder` adds to it and
rebuilds the menu, whose File > Open Recent submenu sends `open-path` to
the focused window, or creates a window when `⌘` is held. The
same list feeds the command bar's `~` picker (see "Renderer state").
Open File (`open-file-dialog`) shows the native picker and records the
choice with `allowPath`, so a file outside the root opens as a tab without
switching folders. The sidebar's right edge is a sash; its width is
`hypertext.sidebarWidth` in localStorage and a CSS variable on the app root.

## Settings and indentation

Settings are one file, `userData/settings.json`, owned by main
(`src/main/settings.ts`): `loadSettings` at startup, `get-settings` and
`update-settings` over IPC, written as a whole with a temp file and rename so
a reader never sees half a document. The shape and defaults are in
`src/shared/settings.ts`; `normalizeSettings` clamps whatever is on disk, so
a hand-edited file cannot break the editor. The renderer keeps a copy in
`settings` state plus `settingsRef` for callbacks, updates it optimistically
in `changeSettings`, and applies it in four places: `EditorPane.tsx`
(font, wrap and its column, minimap via `updateOptions`), `buffers.open` (per-model tab
size and `insertSpaces`, then `detectIndentation` when enabled), and
`savePath` (Prettier on `⌘S` when `formatOnSave` is set, then trim trailing
whitespace and final newline, all as undoable edits before the write), and
the diff and commit views (`diffStyle`, split or unified, which the diff
tab's header toggles; font, size, and tab size follow the editor's). Autosave is an effect in `App.tsx` that subscribes to the
buffer store and saves each dirty, conflict-free file buffer after
`autosaveDelay` ms of quiet; untitled buffers are never autosaved.
`autosaveOnFocusChange` saves every dirty file buffer on window blur, on
`focusout` from a Monaco editor to anywhere outside it, and on a change of
active tab (`saveAllDirty` in `App.tsx`).

The Settings tab is the virtual path `settings:` (`SETTINGS_PATH` in
`lib/paths.ts`). It sits in a group's tab list like a file, so it can be
closed, reordered, and split, but it has no model: `EditorGroup.tsx` renders
`SettingsView` and hides the group's `EditorPane` instead of unmounting it,
so the Monaco instance and its view states survive. `isVirtual` keeps both
untitled and settings tabs out of the persisted layout and out of every
file operation. "Open the file" in the view opens `settings.json` itself as
a normal tab (`get-settings-path` records it with `allowPath`).

The status bar shows the active model's indentation and clicking it calls
`show-indent-menu`; choices come back as `indent-action` and are applied to
the model (`updateOptions`, Monaco's convert actions, or
`detectIndentation`). `onDidChangeOptions` on the active model bumps a
counter so the label re-renders.

## Formatting

Format Document (`⇧⌥F`, the Edit menu, the palette, and Monaco's right-click
menu) and the `formatOnSave` setting both run Prettier. It ships in the app
as a runtime dependency and runs in main (`src/main/format.ts`) because
config resolution reads the disk: `.prettierrc` in any of its forms,
`.editorconfig`, and the open folder's `.prettierignore` apply, re-read on
every call so an edit to them counts at once; the editor's tab size and
spaces setting are the fallback when a project has no config. The
`format-text` handler checks the path with `insideRoot` like a file read;
an untitled buffer sends `path: null` and a name whose extension picks the
parser. The result says `skipped: 'ignored' | 'unsupported'` instead of
silently returning the text, and a syntax error rejects with Prettier's
first line only (the code frame does not fit the status bar).

`src/renderer/src/lib/format.ts` registers one Monaco document formatting
provider for the language ids Prettier has a parser for, which is what puts
Format Document in Monaco's context menu and lets Monaco's own action (it
binds `⇧⌥F` itself, ahead of the menu) apply the result as minimal edits, so
the cursor stays put and undo is one step. `lib/monaco.ts` switches off
Monaco's built-in JSON, CSS, HTML, and TypeScript formatters: Monaco picks
the newest registered provider, and theirs register when a language first
loads. The provider never throws (Monaco would rethrow as an unhandled
error); skips and syntax errors reach the status bar through
`setFormatReporter`, so a failed format never blocks a save. `formatDocument`
in `App.tsx` runs the action when a group shows the file and calls the
provider plus `applyMinimalEdit` otherwise; the menu item still matters for
files Monaco has no provider for, where it reports "No formatter for".
`savePath` formats only when `saveActive` (`⌘S`) asks; the autosave timer
and the focus-change save never do.

## Hot exit

Quitting with unsaved changes never asks and never loses them. The renderer
mirrors every dirty buffer into `userData/backups/<sha1 of path>.json`
(`src/main/backups.ts`, written atomically): an effect in `App.tsx`
subscribes to the buffer store, writes a path 500 ms after it turns dirty
(at most once per half second while typing), and deletes the backup once the
path is clean or closed. Main's `close` handler on the window prevents the
first close, sends `flush-backups`, and lets the second close through when
the renderer answers `backups-flushed` or after 1.5 s, whichever comes first.
Because preventing that close cancels a `Cmd+Q`, `before-quit` sets a flag
and each window's `closed` handler calls `app.quit()` again. The old
`beforeunload` discard prompt is gone; closing a tab still asks.

On boot, after the folder and its layout are back, `restoreBackups` reads
`list-backups`, which hands each window the backups of files inside its
folder, and the oldest window the untitled buffers and files in no open
folder, so several windows restore between them without duplicates (main
records file paths with `allowPath` so ones outside the root open too).
For each it calls `buffers.restore(path, content, base)`:
the model is created from the disk text (or '' for untitled) and the backup
applied on top as a minimal edit, so the tab comes back dirty with the disk
version as its saved state, and undo works. Paths not already in the layout
open in the active group.

## Command line

`hypertext` is a shell script (`cliScript` in `src/main/cliInstall.ts`) that
runs the app's own binary with `ELECTRON_RUN_AS_NODE=1` on `out/main/cli.js`,
a third main entry. That script (`src/main/cli.ts`, argument parsing in
`src/shared/cli.ts`) resolves paths against the shell's working directory,
splits `file:line:col` when the literal path does not exist, spools `-` to a
temp file, and sends one JSON line to the app over a socket named from the
user data directory (`src/main/cliPaths.ts`), so a smoke run talks to its
own app. If nothing is listening it spawns the app with `--from-cli` and
retries.

`src/main/cliServer.ts` classifies each path (directory, file, or missing;
files get `allowPath`), picks the window with `windowForCli` (see
"Windows"), and sends `cli-open` to that renderer once it has said
`renderer-ready`. The `onCliOpen` effect in `App.tsx` does the opening:
folders become the root, files open in that window (no folder switch; with
no folder open, the file's folder opens first),
a missing path is an empty buffer created on save, piped text is an untitled
buffer, `line:col` waits in `pendingPositionRef` until the editor shows the
model. It answers `cli-opened` with the paths used; `--wait` then holds the
socket until those paths leave the tab set every renderer reports through
`open-paths`. `--from-cli` makes boot open one window that shows nothing
and defers its hot exit restore until that first request; the session is
not reopened. `requestSingleInstanceLock` keeps one
app per user data directory; a second plain launch goes through
`second-instance` and `openPathInWindow`.

## Default editor

macOS keeps the default app per uniform type identifier in Launch
Services, and Electron has no API for it (`setAsDefaultProtocolClient` is
URL schemes only). `src/main/defaultEditor.ts` runs a JXA script through
`osascript -l JavaScript` that resolves each extension to its type with
`UTType.typeWithFilenameExtension` (system types like `public.json` where
macOS has one, `dyn.*` types otherwise), asks NSWorkspace which app opens
each, and with `set` calls `setDefaultApplication(at:toOpenContentType:)`
for the ones that are not this app. That call is asynchronous with no
completion usable from JXA, so the script spins the run loop and reads the
handlers back until they agree or four seconds pass. The result is a JSON
list of `{ id, labels, handler, ours }`.

`set-default-editor` in `src/main/index.ts` checks first, returns straight
away when everything is already ours, otherwise shows a native confirmation
listing the extensions, sets, and returns the summary for the status bar
(null when cancelled). `hypertext --default` sets without asking and exits
non-zero when any type stayed elsewhere. Both point Launch Services at the
packaged bundle, or the installed copy when run from `npm run dev`, the same
way `install-cli` does (`appBundle()`). The list of extensions lives with
the script; add to it when `SHIKI_LANGUAGES` grows.

## Search

`src/shared/search.ts` builds the regex (escaping, whole word via Unicode
lookarounds, case flag) and finds matches per line. `src/main/search.ts`
filters the workspace index through picomatch globs (a bare name matches at
any depth and everything beneath it; the filtered list is cached per
include/exclude/index) and hands chunks of 48 paths to a pool of
`worker_threads` running `src/main/searchWorker.ts`, which reads each file
(skipping over 1 MB and binaries) and scans it. Main only merges results and
streams `search-results` batches followed by `search-done`. Workers start on
the first search and exit after a minute idle. The worker is its own electron-vite
entry (`out/main/searchWorker.js`) and `out/main` is unpacked from the asar
because worker threads cannot load scripts from inside it. A new search
cancels the previous one.
Each match carries a bounded window of its line (`text` plus `textStart`),
never the whole line: in a non-git folder a "line" can be a megabyte of
minified bundle, and 5,000 of those cost 700 MB of renderer memory.
`SearchView.tsx` owns the query, options, and results, debounces 250 ms,
renders each file through a `FileResult` component so streamed batches do not
re-render earlier rows, and stays mounted while hidden so state survives
switching views. Clicking a match
sets `pendingRevealRef` and opens the file; an effect selects the range once
the editor shows it. Replace All confirms, applies the same regex to open
buffers as an undoable edit and saves them, then asks main to rewrite the
closed files.

## Viewers: images, PDFs, Markdown and SVG previews

Files the editor cannot show as text open in a viewer instead of a buffer.
`src/shared/viewers.ts` decides by extension (`viewerKind`: raster images and PDF)
and holds the scheme both sides agree on. A viewer tab is an ordinary path
in the layout with no model behind it; `openFile` skips `ensureBuffer` for
it, `restoreLayout` checks it still exists with `inspectPath`, and move,
close, and hot exit leave it alone because it is never dirty.

- The renderer loads the bytes through `hypertext-file://local/<path>`,
  served by `src/main/viewerProtocol.ts` with `protocol.handle`. Every
  request passes `insideRoot`, so the viewer can show only what a file
  operation could read. The renderer's Content Security Policy allows the
  scheme for images and frames only.
- `components/FileViewer.tsx`: images fit the pane and a click shows them
  at actual size; PDFs are Chromium's own viewer in an iframe, which is why
  page navigation and search inside a PDF come for free. While the PDF has
  focus its viewer takes the keyboard, so app shortcuts need a click
  outside it first.
- A `files-changed` event bumps `workspaceStore.fileVersion` for each
  path; a viewer showing that path appends it to the URL and reloads.
- An SVG is text too: `viewerKind` leaves it to the editor (as XML), its
  changes diff as text, and `previewKind` gives it the same toggle as
  Markdown. `SvgPreview` in `FileViewer.tsx` puts the buffer into the image
  view as a `data:` URL, so unsaved edits show and nothing needs
  sanitizing: an image document runs no scripts and loads nothing from
  outside itself. A vector image scales up to fit the pane.
- Markdown files stay text. Toggle Preview (`⌘⇧V`, or the
  Preview/Edit button in the status bar) swaps the active tab between the
  editor and `components/MarkdownView.tsx`, which
  renders the buffer (so unsaved edits show) with `marked`, sanitizes it
  with DOMPurify, colors fenced code with the editor's Shiki highlighter
  once the grammar is loaded, routes relative images through the scheme,
  opens relative links as tabs, and hands other links to the browser.
  Headings get GitHub-style ids (added after sanitizing, so DOMPurify cannot
  drop them), and a `#section` link scrolls the preview to its heading. The
  set of tabs in preview lives in `App.tsx` (`previewPaths`) and is not
  persisted.
- Live preview is the other way to see Markdown, and it edits. It is a
  setting (`markdownLivePreview`, flipped by Toggle Live Preview, `⌥⌘V`, or
  the Live button in the status bar),
  so every `.md`, `.markdown`, and `.mdx` tab follows it. The
  reading preview wins when both apply. See "Live preview" in
  `editor_and_themes.md`.

## Git

The Changes view (the sidebar's third icon, `Ctrl+Shift+G`) replaces
GitHub Desktop for the daily loop: see what changed, read a diff, commit,
push or pull, switch branches, look back through history. Outside a
repository the icon is not there, the sidebar falls back to the tree, and
Git > Changes puts a notice in the status bar. Git itself runs
only in main, in `src/main/git.ts`; the renderer asks through the `git*`
methods of `HypertextApi`. Where the rules came from is in
`borrowed-github-desktop.md`.

- **The runner.** `run()` spawns `git` with `GIT_TERMINAL_PROMPT=0`,
  `TERM=dumb`, and Homebrew's bin on the path (so `gh auth git-credential`
  works from a Dock launch), reads stdout as bytes, and treats the exit codes
  each call names as success. A failure becomes one sentence for the status
  bar through a table of stderr regexes (`FAILURES`); anything unmatched
  shows git's own last lines. Handlers in `registerGitIpc()` check every
  path with `insideRoot`, every commit id with a regex, and rethrow as plain
  `Error`s so the sentence survives Electron's serialization.
- **The hidden index.** The list shows every change against HEAD with a
  checkbox, all checked by default. Commit unstages everything, stages
  exactly the checked paths (both sides of a rename), and commits with the
  message on stdin. Anything staged by hand in a terminal simply appears as
  a change. Unchecked rows survive status refreshes (`excluded` in
  `App.tsx`) and are forgotten when the row goes away.
- **Diff tabs** are the virtual path `diff:<root-relative path>` and render
  `components/DiffView.tsx`: HEAD's blob (`git show HEAD:path`, the old path
  for a rename) against the working copy, drawn read-only by
  `@pierre/diffs` (`MultiFileDiff`, split or unified per the `diffStyle`
  setting, the editor's font and theme). When the file has an open buffer
  the right side is the buffer, debounced, so the diff follows unsaved
  edits; otherwise it is the disk, re-read when the watcher bumps the file
  or HEAD moves. Enter or the header button opens the file, and Show
  Changes for Active File (`⌥⌘D`) flips between a file and its diff. Images
  show before and after through the viewer scheme with `?rev=HEAD`; binary
  files and sides over 4 MB get a placeholder instead of a render.
- **Commit pages** are `commit:<sha>/<summary>` (the summary only labels the
  tab) and render `components/CommitView.tsx`: the message with co-author
  trailers stripped, author, date, id, refs, a file list with counts from one
  `git log --raw --numstat` call, and every file's diff on one scrolling
  `CodeView`, parsed from one `git log --patch` call against the first
  parent. Unchanged context loads per file only when a hunk is expanded
  (`loadDiffFiles` asks main for both blobs). A patch over 4 MB shows the
  file list only. The `CodeView` element must be the scroll container
  (`.commit-diffs` has `overflow: auto`, its wrapper hides overflow): the
  library keeps its rows in a sticky container and listens for scroll on
  its own root, so a scrolling wrapper leaves the diffs pinned under the
  header.
- **History** loads 100 commits at a time (`git log` with `%x00` fields and
  `-z`) and the next page when the list is within a few rows of the bottom;
  commits in `@{upstream}..HEAD` get an arrow. It reloads when HEAD, the
  upstream, or the ahead count changes.
- **Sync** is one button whose action follows the branch: publish (push with
  `--set-upstream`) when there is no upstream, pull when behind, push when
  ahead, fetch otherwise, and nothing without a remote. Pull adds `--ff` only
  when the user has no `pull.ff`. The status bar shows what ran and what it
  did; the button shows "Last fetched" from `FETCH_HEAD`'s mtime.
- **Undo** is a mixed reset to the parent (deleting the ref for a root
  commit) and puts the message back in the box; the bar shows while HEAD is
  still the commit made here. Reset to This Commit (history's context menu)
  is the same reset to an older commit, confirmed first. Discard unstages
  the paths, restores the tracked ones from the index, and moves the rest to
  the Trash, confirmed first; conflicted files take HEAD's side.
- **Branches** come from `for-each-ref` over heads and remotes (a
  remote-only name becomes a row that creates the tracking branch) and show
  in the command bar's `@` mode (`⇧⌘B`), current first, newest first after
  that. Typing a name no branch has offers to create it from the current
  one; `check-ref-format` validates it.
- **Open on GitHub** and Create Pull Request parse the `origin` URL
  (https, ssh, scp-like, git) into a web address and open it in the browser;
  GitLab hosts get their own commit and merge request paths.
- **Menus.** Every git command lives in the Git menu of
  `src/shared/commands.ts`. Rows in the Changes list and commits in History
  have native context menus (`showChangeMenu`, `showCommitMenu` in
  `src/main/contextMenu.ts`); choices that need tabs or git come back as
  `change-action` and `commit-action`.

## Security boundary

`src/main/fs.ts` keeps a root per window and rejects any path outside the
requesting window's, except paths the user picked in a native dialog or
handed over from the OS (`allowPath`). A root is set only by the
`open-folder` handler, from the window that called it. Every read or write
the renderer can request goes through `assertInsideRoot` there with the
sender (including `replace-in-files`, which checks each path before
`src/main/search.ts` rewrites it). The workspace and search modules read on
their own, but only below the root they were opened with. Git handlers take
root-relative paths and check each one the same way before git sees it.
The viewer scheme cannot tell windows apart, so it accepts a file inside
any open window's folder (`insideAnyRoot`), and its `?rev=` serves a blob
only from the root that contains the file. Adding a file operation means
adding it to `fs.ts` first, then to `HypertextApi`.

Files over 20 MB and files with a null byte in the first 8 KB are refused
with an error; the renderer shows the message in the status bar. Images and
PDFs never reach `readFile`: they stream through the `hypertext-file:`
scheme, which applies the same root check (see "Viewers").

## Renderer state

`src/renderer/src/App.tsx` owns all state. It is deliberately one component
with a handful of `useState` hooks rather than a store.

- Open files live in a `BufferStore` (`src/renderer/src/lib/buffers.ts`), one
  Monaco `ITextModel` per absolute path, shared by every editor group that
  shows the file. A model lives until no group holds it or a different
  folder is opened, so switching tabs keeps undo history and unsaved edits.
  Closing the last tab of a dirty file asks first.
- The editor area is a split tree (`lib/layout.ts`): leaves are groups with
  a tab list and active tab; inner nodes split children in a row or column
  with fractional sizes. `layout` in `App.tsx` replaces the old flat tab
  list; `activeGroup` is where commands act and where new files open.
  `LayoutView.tsx` renders the tree with sashes, `EditorGroup.tsx` renders
  one group: its `Tabs`, its own `EditorPane` (one Monaco per group, tracked
  in `editorsRef`), and while a tab is dragged, a drop overlay. Dropping on
  an edge band calls `splitGroup`, the middle calls `moveTab`, the tab strip
  calls `moveTab` with an index. A group closes when its last tab leaves.
  Focus moves between groups by measuring `[data-group]` rectangles on
  screen. The layout is saved per folder (`hypertext.layout:<root>` in
  localStorage, relative paths) and restored on open, dropping files that no
  longer read.
- Untitled buffers (`Cmd+N`) are keyed `untitled:<name>` and get a
  `monaco.Uri.parse` URI instead of a file URI (`uriFor` in `buffers.ts`).
  They are left out of the persisted layout. Save As (`save-as` in main)
  shows the native dialog, writes, and records the chosen path with
  `allowPath` so it stays readable and writable even outside the root; the
  renderer then moves the tab to the new path.
- Dirty tracking compares the model's `getAlternativeVersionId()` against the
  id recorded at load or save. React reads it via `useSyncExternalStore`.
  Our own saves are recognized by an FNV-1a hash of the saved text
  (`BufferStore.matchesSaved`), not a retained copy. Reloads from disk and
  Replace All go through `applyMinimalEdit`, one edit spanning only the
  changed region, so untouched lines keep their tokens and the undo entry
  stays small.
- Git status and per-directory change counters live in
  `lib/workspaceStore.ts`, not in context. Tree nodes subscribe with
  `useGitStatus` and `useDirVersion`, which return primitives, so a git
  refresh re-renders only the nodes whose status changed. File nodes receive
  `active` and `isDirty` booleans rather than the active path and the dirty
  set, so a tab switch re-renders two nodes.
- The React Compiler (`babel-plugin-react-compiler` in
  `electron.vite.config.ts`) memoizes components and callbacks. The
  `react-hooks` lint rules are the compiler's own, which is why "cannot access
  refs during render" and "setState in effect" are errors: code that fails
  them would be skipped by the compiler.
- The file tree (`components/FileTree.tsx`) reads each visible folder when
  its row appears and again when the watcher bumps that folder's version in
  `workspaceStore`; Refresh Folder remounts the tree with a `key`. A folder
  whose only child is a folder folds into one row (`readChain`). Rows carry
  `data-path`, `data-dir`, `data-expanded`, and `data-parent`, so the
  keyboard (`lib/treeKeys.ts`, the sidebar body is the one Tab stop) and drag
  (`lib/treeDrag.ts`, ending in `dropOnFolder`, which shares `movePath` with
  rename) handlers on the sidebar body resolve targets with `closest()`.
  `revealPath` and `revealFocus` in `WorkspaceContext` open the folders above
  the active file and, for Reveal in Sidebar, focus its row once. Git tints
  come from `GitDecorations` (`lib/git.ts`); a folder that merely contains
  changes gets `contains:<status>` and a dot instead of a tint. Where these
  ideas came from is in `borrowed.md`.
- The command bar (`components/CommandBar.tsx`) is the search bar in the
  title strip. Idle, it is a read-only input (`.title-search`) whose
  placeholder is the folder name; a click or focus opens it. Open, it
  has five modes by prefix: files (fuzzysort over the index, recent files
  when empty), `:` line number, `>` commands, `~` recent folders (Recent
  Folders…, `⌃R`), and `@` branches (Switch Branch…, `⇧⌘B`: loaded from
  main's `git-branches` handler each time the bar opens, current first,
  newest first after that, remote-only names included; a typed name no
  branch has becomes a "Create branch" row). The command list is the shared app commands plus Monaco's
  `getSupportedActions()` captured at open time (reading the editor ref
  during render is a lint error). The folder list comes from main's
  `recent-folders` handler each time the bar opens: folders that still exist,
  minus the current one, with paths shortened to `~` for display.
- Boot does not wait for the editor runtime. Monaco itself is a static import
  and models can be created immediately, so the initial folder and its
  remembered tabs open while Shiki's highlighter is still loading; colors
  arrive when the lazy tokens provider resolves. Only the theme effect and the
  command palette's editor actions need `runtime`.
- UI state persists in `localStorage` under the `hypertext.` prefix through
  `lib/storage.ts`: `theme`, `sidebar` (visible/hidden), `sidebarWidth`,
  and `layout:<root>` per folder. localStorage is shared by every window,
  which is why the folders to reopen live in main's session file instead
  (see "Windows"). Editor settings are not here; they are the JSON file
  described in "Settings and indentation".

The watcher keeps the tree, index, git status, and open buffers current (see
"Files that change on disk").

## Window and layout

macOS uses `titleBarStyle: 'hiddenInset'`, so there is no native title bar.
`App.tsx` renders a full-width 38px `.titlebar` strip that is the drag region;
`CommandBar.tsx` sits in it as a search bar with the folder name as its
placeholder, and becomes the live input when opened. Below it the sidebar and the editor are inset panels with
rounded corners and a gap, on a window background (`--bg-app`) computed from
the theme's darkest chrome color. The editor panel clips to its rounded
corners, so Monaco runs with `fixedOverflowWidgets` to keep hover and suggest
widgets from being cut off. The sidebar has three views behind a three-icon
switch, Explorer, Search, and Changes, all kept mounted; the Changes icon
hides when the folder is not a git repository. The status bar is
flush along the bottom. `⌘B` removes the sidebar column entirely (`.sidebar-hidden` on
the app root). All icons are Feather, via `react-feather`.
