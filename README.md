# hypertext

A deliberately small text editor for the desktop, built from the pieces that
make VS Code's core: Monaco for editing, Shiki for highlighting and themes,
Electron for the window. Folder tree, tabs, split panes, a command bar,
search across files, and git: status in the tree, plus a Changes view that
commits, pushes, pulls, switches branches, and shows history with read-only
diffs. No extensions.

## What you get

- **Folder tree** in the left sidebar, with small type badges (TS, JS, MD,
  ...) instead of icon packs. It watches the folder, so files created or
  removed elsewhere show up on their own. Long names shorten before the
  extension, single-child folder chains fold into one row (`src / main /
java`), the folders above the open file open on their own, and you can
  drag a file onto a folder to move it. Tab into the tree for arrow-key
  navigation. `⌘B` hides it.
- **Tabs** for open files. Each keeps its edits and undo history until closed.
- **Split panes.** Drag a tab to an edge of the editor to split there, or onto
  another pane's tab strip to move it. `⌘\` and `⌥⌘\` split right and down.
  Drag the divider to resize. The layout is remembered per folder.
- **Command bar** in the title strip: `⌘P` fuzzy-finds files, `:42` jumps to
  a line, `>` lists every app command plus Monaco's editor actions, `~`
  switches to a recent folder, `@` switches or creates a branch.
- **Search across files** in the sidebar (`⇧⌘F`): match case, whole word,
  regex, include and exclude globs, results grouped by file, and Replace All
  that edits open tabs undoably and rewrites the rest on disk.
- **Right-click** any file or folder: New File, New Folder, Reveal in Finder,
  Open in Terminal, Find in Folder, Copy Path, Rename, Delete (to the Trash).
- **Drop a folder or file** on the Dock icon or the window to open it. A
  folder gets the window already showing it or a new one; a file goes to the
  window whose folder holds it, or opens as a loose tab.
- **Windows**: `⇧⌘N` opens a new window, File > Open Folder in New Window…
  picks a folder for one, and `⌘`-clicking a recent folder does the same.
  Every window open at quit comes back on the next launch.
- **Files that change on disk** reload if you have no edits. If you do, the
  tab gets a warning and saving asks whether to overwrite or reload.
- **Git status** in the tree: modified, added, and untracked files are
  tinted with a trailing letter, folders with changes inside get a dot,
  ignored files are dimmed, and the branch with ahead/behind counts sits in
  the status bar.
- **Changes view** (the sidebar's third icon, `⌃⇧G`, only in a git
  repository) does what GitHub Desktop did. Every change since the last
  commit is a row with a checkbox;
  click one for a read-only diff (split or unified) that follows your
  unsaved edits, `⌥⌘D` flips between a file and its diff, and Enter in a
  diff opens the file. Write a summary, `⌘↩` commits the checked files, and
  an Undo bar takes the commit back with its message. One button under the
  branch publishes, pushes, pulls, or fetches, whichever the branch needs,
  and says when it last fetched. Right-click a row to discard its changes
  (untracked files go to the Trash) or add it to `.gitignore`.
- **History** in the same view: the branch's commits with an arrow on the
  ones not pushed yet. Click one for a page with the message, author, files
  with line counts, and every diff, with unchanged context a click away.
  Right-click for Undo, Reset to This Commit, Copy SHA, or View on GitHub.
- **Branches** from the command bar (`⇧⌘B`): switch to a local or remote
  branch, or type a new name to create one. The Git menu also has Open on
  GitHub and Create Pull Request for the current branch. Pushing uses
  whatever credentials git already has; nothing is stored by the app.
- **Monaco editor**: find and replace, multi-cursor, bracket colorization,
  folding, everything VS Code's editor does out of the box.
- **Real syntax highlighting** from TextMate grammars via Shiki, for
  JavaScript, TypeScript, JSX/TSX, JSON, HTML, CSS/SCSS/Less, Markdown, MDX,
  Python, Rust, Go, YAML, TOML, shell, SQL, Java, C, C++, C#, Ruby, PHP, XML,
  Dockerfile, INI, Swift, Kotlin, Lua, GraphQL, Vue, and Svelte.
- **Themes**: every theme Shiki bundles (GitHub, Catppuccin, Dracula, Nord,
  One Dark Pro, Rosé Pine, Solarized, Tokyo Night, ...). The sidebar and
  status bar recolor themselves from the theme's workbench colors.
- Unsaved files show a dot in the tree and the status bar. Closing with
  unsaved changes asks first.
- **Format Document** (`⇧⌥F`) runs Prettier, honoring the project's
  `.prettierrc`, `.editorconfig`, and `.prettierignore`. Turn on "Format on
  save" in Settings to run it on `⌘S` too; autosave never formats.
- **Settings** (`⌘,`) open as a tab: font size and family, word wrap and
  the column it wraps at, minimap, tab size and spaces vs tabs (with detection from the file), trim
  trailing whitespace and add a final newline on save, format on save, autosave after a
  delay, and save when focus leaves the editor. They live in one `settings.json` you can also edit by hand.
- **Hot exit**: quit with unsaved changes and they are back on the next
  launch, untitled buffers included. Quitting never asks; closing a tab
  still does.
- **Indentation** for the open file sits in the status bar (`Spaces: 2`).
  Click it to change the size, switch to tabs, convert the file, or detect
  again.
- Every shortcut is listed in Help > Keyboard Shortcuts (`⇧⌘/`).
- The last folder and theme are remembered between launches.

## Using it

| Action                      | How                                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Open a folder               | `⌘O`, File > Open Recent, or `hypertext <dir>`                                                                    |
| Open one file from anywhere | `⇧⌘O`                                                                                                             |
| New file                    | `⌘N`. It stays in memory until `⌘S` asks where to save it                                                         |
| Save, Save As               | `⌘S`, `⇧⌘S`                                                                                                       |
| Format the file             | `⇧⌥F`, or Edit > Format Document                                                                                  |
| Settings                    | `⌘,`, or File > Settings…                                                                                         |
| Quit with unsaved work      | `⌘Q`. Unsaved buffers come back on the next launch                                                                |
| Change indentation          | Click `Spaces: 2` (or `Tab Size: 4`) in the status bar                                                            |
| Open a file                 | Click it in the sidebar, or `⌘P` and type part of its name                                                        |
| Go to line                  | `⌘P`, then `:` and the number                                                                                     |
| Run a command               | `⇧⌘P`, or `⌘P` and `>`                                                                                            |
| Search in files             | `⇧⌘F`. `⇧⌘E` returns to the tree                                                                                  |
| See what changed            | `⌃⇧G`, or Git > Changes. Click a row for its diff, `⌥⌘D` for the active file's                                    |
| Commit                      | Type a summary in the Changes view, then `⌘↩`. Undo is the button under the box                                   |
| Push, pull, fetch           | The button under the branch name, or `⌥⌘P`, `⌥⌘L`, Git > Fetch                                                    |
| Switch or create a branch   | `⇧⌘B` (or `⌘P` and `@`), then pick one or type a new name                                                         |
| History                     | Git > History, then click a commit                                                                                |
| Open on GitHub              | `⌥⌘G`; Git > Create Pull Request… for the current branch                                                          |
| New file, rename, delete    | Right-click in the tree                                                                                           |
| Move a file or folder       | Drag it onto a folder in the tree                                                                                 |
| Find the open file in tree  | `⌥⌘E`, or View > Reveal Active File in Sidebar                                                                    |
| Move around the tree        | Tab into the sidebar, then arrow keys, Home, End, Enter                                                           |
| Reveal, copy path           | `⌥⌘R`, `⌥⌘C` on the active file                                                                                   |
| Switch tabs                 | Click a tab, `⌘1` to `⌘9`, or `⌥⌘→` and `⌥⌘←`                                                                     |
| Split panes                 | Drag a tab to an edge, or `⌘\` right and `⌥⌘\` down                                                               |
| Move between panes          | `⌃⌘←` `⌃⌘→` `⌃⌘↑` `⌃⌘↓`                                                                                           |
| Close a tab                 | `⌘W`, the ×, or middle-click. `⇧⌘T` reopens it. Right-click a tab for Close Others, Close to the Right, Close All |
| Toggle or resize sidebar    | `⌘B`; drag its right edge                                                                                         |
| Switch theme                | The picker at the bottom right                                                                                    |
| Refresh tree                | Automatic. `⌘⇧R` forces it                                                                                        |

Closing a tab with unsaved changes asks first. Opening a different folder
switches to that folder's remembered tabs and panes.

## Command line

Help > Install 'hypertext' Command in PATH puts a `hypertext` command on
your PATH (Homebrew's bin if it is there, else `~/.local/bin`). Then:

```bash
hypertext .                  # open this folder in its window, or a new one
hypertext src/index.ts:42:7  # open a file at a line and column
hypertext notes.md           # a file that does not exist yet, created on save
git diff | hypertext -       # read standard input into an untitled buffer
hypertext --wait file.txt    # come back when the tab closes
hypertext --reveal file.txt  # and select it in the sidebar
```

`git config --global core.editor "hypertext --wait"` makes it your git
editor. A file goes to the window whose folder holds it, else the focused
window without switching folders; with no folder open, its folder opens
first.
`hypertext --help` lists the rest.

## Running from source

```bash
npm install
npm run dev            # live window with hot reload
npm run build          # production build into out/
npm start              # run that build
npm run build:mac      # package a .app / .dmg into dist/
npm run install:mac    # build, then replace /Applications/hypertext.app (~/Documents if that is blocked)
```

Requires Node 20.19 or newer. Developed and tested on macOS.

## Development

```bash
npm run typecheck      # tsc for main/preload and renderer
npm run lint           # eslint
npm run smoke          # launch the built app with Playwright and drive it
npm run perf boot      # timings and memory for three warm launches
npm run perf:check     # work counts that may only go down (perf-baseline.json)
```

The smoke test opens a temp copy of `scripts/fixture` (made into a git repo)
and drives the real window through every feature, from the tree and tabs to
a commit, its undo, a commit page, hot exit, and the command line. It takes
over the screen for about a minute because the window is real. Screenshots
land in `out/smoke/`. Build first.

Notes for coding agents live in `CLAUDE.md` and `agent_docs/`.

## How it is put together

- `src/main/` (Node): window, menus, filesystem access restricted to the
  open folder, the folder watcher, file index, search, and every git
  command (`git.ts`: status, diffs, commit, undo, discard, push, pull,
  fetch, branches).
- `src/preload/`: the `window.api` bridge, typed in `src/shared/types.ts`.
- `src/renderer/src/`: the React app. `lib/monaco.ts` wires Shiki's grammars
  and themes into Monaco; `lib/chrome.ts` turns theme colors into CSS
  variables for the rest of the window; `lib/layout.ts` is the split tree
  behind panes; `lib/buffers.ts` holds one Monaco model per open file;
  `components/ChangesView.tsx`, `DiffView.tsx`, and `CommitView.tsx` are
  the git views, the last two drawn by `@pierre/diffs`.
