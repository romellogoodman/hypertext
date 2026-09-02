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

## Data flow

1. The renderer calls `window.api.*` (typed by `HypertextApi` in
   `src/shared/types.ts`).
2. `src/preload/index.ts` forwards each call over `ipcRenderer.invoke` to a
   channel of the same name.
3. `src/main/index.ts` registers the handlers in `registerIpc()` and delegates
   filesystem work to `src/main/fs.ts`.

`confirmDiscard` is the one synchronous call (`ipcRenderer.sendSync`). It backs
the `beforeunload` guard in `App.tsx`, which cannot await.

## Workspace events (main to renderer)

`src/main/workspace.ts` owns everything that keeps the renderer current after
a folder opens. `open-folder` returns the root listing immediately and then
starts the workspace, which pushes `workspace-event` messages
(`WorkspaceEvent` in `src/shared/types.ts`):

- `index`: every file under the root as relative paths, for Go to File. From
  `git ls-files --cached --others --exclude-standard` in a repo (so nested
  `.gitignore`s are honored), otherwise a walk that honors the root
  `.gitignore`. Capped at 100k entries.
- `changed`: absolute directories whose listing changed, from a chokidar
  watcher debounced 200ms. The watcher ignores `node_modules`, gitignored
  paths, and all of `.git` except `HEAD`, `index`, and `refs`.
- `git`: branch, ahead/behind, and every changed, untracked, or ignored path
  from one `git status --porcelain=v2 --branch -z --ignored` call. Refreshed
  after any fs batch and whenever the window regains focus. `repo: false`
  when git is missing or the root is not a repo's top level.

The renderer compares each event's `root` against a ref (not React state) so
events that arrive before the re-render are still attributed correctly.
`git status` paths are relative with forward slashes; `toRelative()` in
`lib/workspaceContext.ts` converts tree paths to match.

Every command is declared once in `src/shared/commands.ts` with its label,
accelerator, and menu. `src/main/menu.ts` builds the File, View, Go, and Help
menus from that list, so the shortcuts are OS accelerators. `App.tsx`'s
`runCommand` is the single switch that acts on a command id, whether it came
from a menu or the `>` palette. The only shortcut outside the list is
Cmd/Ctrl+1..9 for tabs, a window keydown listener in `App.tsx`. Menu clicks send a
`menu-action` message to the renderer, which `App.tsx` subscribes to through
`window.api.onMenuAction`. Menu item ids are the command ids, which is how
`scripts/smoke.mjs` clicks them.

## Security boundary

`src/main/fs.ts` keeps a single `root` and rejects any path outside it. The
root is set only by the `open-folder` handler. Nothing else in main touches
the filesystem, so adding a new file operation means adding it there and
routing it through `assertInsideRoot`.

Files over 20 MB and files with a null byte in the first 8 KB are refused
with an error; the renderer shows the message in the status bar.

## Renderer state

`src/renderer/src/App.tsx` owns all state. It is deliberately one component
with a handful of `useState` hooks rather than a store.

- Open files live in a `BufferStore` (`src/renderer/src/lib/buffers.ts`), one
  Monaco `ITextModel` per absolute path. `openPaths` in `App.tsx` is the tab
  order and `activePath` the visible one. A model lives until its tab is
  closed or a different folder is opened, so switching tabs keeps undo
  history and unsaved edits. Closing a dirty tab asks first.
- Dirty tracking compares the model's `getAlternativeVersionId()` against the
  id recorded at load or save. React reads it via `useSyncExternalStore`.
- The file tree (`components/FileTree.tsx`) loads directory contents lazily on
  expand and holds them in component state. `WorkspaceContext` carries a
  per-directory version map; when the watcher reports a directory, its
  version bumps and the expanded node re-reads itself. Refresh Folder bumps a
  `key` on the whole tree instead. Git tints come from `GitDecorations`
  (`lib/git.ts`), which answers file and folder status by relative path;
  folders inherit the most significant status beneath them.
- The command bar (`components/CommandBar.tsx`) is the title pill. Open, it
  has three modes by prefix: files (fuzzysort over the index, recent files
  when empty), `:` line number, `>` commands. The command list is the shared
  app commands plus Monaco's `getSupportedActions()` captured at open time
  (reading the editor ref during render is a lint error).
- Settings persist in `localStorage` under the `hypertext.` prefix through
  `lib/storage.ts`: `theme`, `lastFolder`, and `sidebar` (visible/hidden).

The watcher keeps the tree, index, and git status current, but open buffers
are not reloaded: a file changed on disk while its tab is open will be
overwritten on Save.

## Window and layout

macOS uses `titleBarStyle: 'hiddenInset'`, so there is no native title bar.
`TitleBar.tsx` draws a full-width 38px strip with the folder name centered in
a pill; the strip is the drag region. Below it the sidebar and the editor are
inset panels with rounded corners and a gap, on a window background
(`--bg-app`) computed from the theme's darkest chrome color. The editor panel
clips to its rounded corners, so Monaco runs with `fixedOverflowWidgets` to
keep hover and suggest widgets from being cut off. The status bar is flush
along the bottom. `⌘B` removes the sidebar column entirely (`.sidebar-hidden`
on the app root).
