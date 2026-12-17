# Features

Every feature the app has, one row each, grouped by where you meet it. This
is an index, not a manual: README says what each does in prose,
`src/shared/commands.ts` owns the menus and shortcuts, and `scripts/smoke.mjs`
proves the ones it can. Nothing here is dated or versioned; `git log` has the
order things landed in.

Keeping it current: when a feature lands, add its row to the section it
belongs to, with the name of the smoke step that drives it. Write `none` when
no step does, so the gap shows instead of hiding. When a feature goes, delete
its row. `/close-out` updates this file along with the README.

Keys are macOS. Menu paths use the item labels from `commands.ts`.

## Opening things

| Feature                                                             | How                                                                                                                 | Smoke step                                                               |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Open a folder as the root                                           | `⌘O`, File > Open Folder…, the button on the empty screen                                                           | opens the folder from argv and lists it                                  |
| A new window, empty or on a folder of its own                       | `⇧⌘N`, File > Open Folder in New Window…, `⌘`-click a recent folder                                                 | opens a folder handed over by the OS in a new window                     |
| Open one file from anywhere as a tab, folder unchanged              | `⇧⌘O`, File > Open File…                                                                                            | opens a single file from anywhere with Open File                         |
| The last ten folders, with Clear Recent                             | File > Open Recent                                                                                                  | closes other tabs from the tab menu and lists the folder in Open Recent  |
| Switch to a recent folder from the keyboard                         | `⌃R`, Go > Recent Folders…, or `~` in the command bar                                                               | switches folders from the ~ picker, then closes the window               |
| Drop a folder or file on the Dock or the window, Open With          | Finder; a folder gets the window showing it or a new one, a file the window whose folder holds it, else a loose tab | opens a file handed over by the OS (Dock drop, Open With) as a loose tab |
| A second launch hands its path to the right window                  | automatic; the app holds the single-instance lock                                                                   | opens folders and files from the command line, with line:column          |
| Every window from the last quit, and the theme, come back on launch | automatic                                                                                                           | none                                                                     |

## Sidebar tree

| Feature                                                        | How                                                                   | Smoke step                                                                   |
| -------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| The folder as a tree, two-letter type badges instead of icons  | first sidebar icon, `⇧⌘E`, View > Explorer                            | labels files with type badges                                                |
| Tree follows the disk: files made or removed elsewhere show up | automatic; one recursive watcher, gitignore-aware, skips node_modules | moves a file by dropping it on a folder (the file is written outside first)  |
| Force a refresh                                                | `⇧⌘R`, File > Refresh Folder                                          | none                                                                         |
| Long names shorten before the extension                        | automatic                                                             | sorts dotfiles first and keeps the extension of long names                   |
| Dotfiles sort first                                            | automatic                                                             | sorts dotfiles first and keeps the extension of long names                   |
| Single-child folder chains fold into one row                   | automatic                                                             | folds single-child folder chains into one row                                |
| Folders above the active file open on their own                | automatic                                                             | reveals the active file in the sidebar                                       |
| Reveal the active file's row and focus it                      | `⌥⌘E`, View > Reveal Active File in Sidebar                           | reveals the active file in the sidebar                                       |
| Keyboard navigation: arrows, Home, End, Enter                  | Tab into the sidebar                                                  | moves through the tree with the keyboard                                     |
| Indent guides on hover                                         | hover a folder                                                        | none                                                                         |
| Move a file or folder by dragging it onto a folder             | drag a row                                                            | moves a file by dropping it on a folder                                      |
| Hide and show the sidebar, remembered                          | `⌘B`, View > Toggle Sidebar                                           | hides and shows the sidebar from the View menu                               |
| `⌘B` still works while typing in the editor                    | `⌘B`                                                                  | toggles the sidebar with the keyboard while the editor has focus             |
| Resize the sidebar, remembered                                 | drag its right edge                                                   | resizes the sidebar by dragging its edge                                     |
| New File and New Folder, named inline in the tree              | right-click a row or the background                                   | creates a file from the context menu; creates a folder from the context menu |
| Rename inline, keeping open tabs and their history             | right-click > Rename…                                                 | renames a file from the context menu                                         |
| Delete to the Trash, closing its tabs; asks first              | right-click > Delete                                                  | moves a file to the Trash from the context menu                              |
| Reveal in Finder, Open in Terminal                             | right-click; `⌥⌘R` and File > Reveal in Finder for the active file    | none                                                                         |
| Copy Path, Copy Relative Path                                  | right-click; `⌥⌘C`, `⌥⇧⌘C` and the File menu for the active file      | none                                                                         |
| Find in Folder opens Search scoped to that folder              | right-click a folder > Find in Folder…                                | none                                                                         |
| Unsaved files show a dot in the tree and the status bar        | automatic                                                             | marks a file dirty after typing, then saves it                               |

## Tabs and panes

| Feature                                                                             | How                                         | Smoke step                                                                     |
| ----------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------ |
| A tab per open file, keeping edits and undo history until closed                    | click a file                                | shows a tab per open file and closes one from the File menu                    |
| Close a tab; asks when unsaved                                                      | `⌘W`, File > Close Tab, the ×, middle-click | shows a tab per open file and closes one from the File menu                    |
| Reopen the last closed tab                                                          | `⇧⌘T`, File > Reopen Closed Tab             | none                                                                           |
| Jump to a tab by number                                                             | `⌘1` to `⌘9`                                | none                                                                           |
| Next and previous tab                                                               | `⌥⌘→`, `⌥⌘←`, View menu                     | none                                                                           |
| Tab menu: Close Others, Close to the Right, Close All, Reveal in Finder, copy paths | right-click a tab                           | closes other tabs from the tab menu and lists the folder in Open Recent        |
| Split right and split down, duplicating the active file                             | `⌘\`, `⌥⌘\`, View menu                      | splits the editor and moves focus between groups                               |
| Move focus between panes                                                            | `⌃⌘←` `⌃⌘→` `⌃⌘↑` `⌃⌘↓`, View menu          | splits the editor and moves focus between groups                               |
| Drag a tab to an edge to split, to a pane to move, along a strip to reorder         | drag a tab                                  | drags a tab to an edge to split, resizes with the sash, drags it back to merge |
| Resize panes with the divider, at least 10% each                                    | drag the sash                               | drags a tab to an edge to split, resizes with the sash, drags it back to merge |
| A pane closes itself when its last tab leaves                                       | automatic                                   | drags a tab to an edge to split, resizes with the sash, drags it back to merge |
| Tabs, panes, and sizes remembered per folder; missing files dropped                 | automatic; untitled buffers are left out    | none                                                                           |

## Editor

| Feature                                                                                    | How                                                                 | Smoke step                                                                      |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Monaco: find and replace, multi-cursor, folding, bracket colors, all of VS Code's editor   | out of the box                                                      | opens a TypeScript file with Shiki highlighting                                 |
| TextMate highlighting through Shiki for the languages README lists                         | automatic by extension; a grammar loads the first time it is needed | opens a TypeScript file with Shiki highlighting; routes .tsx to the tsx grammar |
| Every theme Shiki bundles; sidebar, status bar, and window recolor from it                 | the picker at the bottom right                                      | switches to a light theme and recolors the chrome                               |
| Monaco's own editor actions in the command palette                                         | `>` in the command bar                                              | runs a command from the > palette                                               |
| Format Document with Prettier, honoring .prettierrc, .editorconfig, .prettierignore        | `⇧⌥F`, Edit > Format Document, right-click in the editor            | formats with Format Document and on save, and says when it cannot               |
| Indentation in the status bar: size, tabs or spaces, convert the file, detect again        | click `Spaces: 2`                                                   | shows indentation in the status bar and changes it from the menu                |
| Binary files and files over 20 MB refused with a status bar notice                         | automatic                                                           | refuses a binary file with a status bar notice                                  |
| Files over 5 MB run light: no occurrence highlights, folding, minimap text, or suggestions | automatic                                                           | none                                                                            |
| Markdown, MDX, and plain text show no suggestions while typing                             | automatic; `⌃Space` still asks                                      | keeps the suggestion popup out of prose until asked                             |
| Lines over 20,000 characters are not tokenized                                             | automatic                                                           | none                                                                            |
| The cursor jumps instead of gliding                                                        | Monaco's default                                                    | none                                                                            |

## Saving and files on disk

| Feature                                                                            | How                                              | Smoke step                                                        |
| ---------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------- |
| New untitled buffer, numbered, saved through the native dialog                     | `⌘N`, File > New File; `⌘S` asks where           | creates an untitled file with New File and saves it with a name   |
| Save, Save As; a file saved outside the folder stays editable                      | `⌘S`, `⇧⌘S`, File menu                           | marks a file dirty after typing, then saves it                    |
| A clean buffer reloads when its file changes on disk, as one undoable edit         | automatic                                        | reloads a clean buffer when its file changes on disk              |
| A dirty buffer gets a warning instead; saving asks overwrite, reload, or cancel    | automatic                                        | flags a dirty buffer when its file changes on disk, then recovers |
| Autosave after a delay                                                             | Settings > autosave delay                        | autosaves a changed file after the configured delay               |
| Save when focus leaves: a tab switch, a click elsewhere, the app in the background | Settings > save when focus leaves                | saves when focus leaves the editor                                |
| Format on save; autosave never formats                                             | Settings > format on save                        | formats with Format Document and on save, and says when it cannot |
| Trim trailing whitespace and add a final newline on save                           | Settings                                         | none                                                              |
| Hot exit: unsaved buffers, untitled ones included, come back after quitting        | automatic; backups half a second after each edit | keeps unsaved buffers across a quit (hot exit)                    |

## Command bar

| Feature                                                         | How                                                             | Smoke step                                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------- |
| The title bar is the search bar, folder name as its placeholder | click or Tab into it                                            | opens the folder from argv and lists it                    |
| Fuzzy file open from the workspace index                        | `⌘P`, Go > Go to File…                                          | opens a file from Go to File                               |
| Go to line                                                      | `⌘P` then `:42`                                                 | jumps to a line with :                                     |
| Command palette: every app command plus Monaco's actions        | `⇧⌘P`, Go > Command Palette…, or `⌘P` then `>`                  | runs a command from the > palette                          |
| Recent folders; `⌘`-click or `⌘↩` opens one in a new window     | `⌃R`, Go > Recent Folders…, or `⌘P` then `~`                    | switches folders from the ~ picker, then closes the window |
| Switch to a branch or create one                                | `⇧⌘B` Git > Switch Branch…, Git > New Branch…, or `⌘P` then `@` | none                                                       |

## Search across files

| Feature                                                                          | How                                            | Smoke step                             |
| -------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------- |
| Search view in the sidebar                                                       | `⇧⌘F`, View > Search in Files; `⇧⌘E` goes back | searches across files from the sidebar |
| Match case, whole word, regex                                                    | toggles beside the query                       | searches across files from the sidebar |
| Include and exclude globs                                                        | behind the … button                            | none                                   |
| Results grouped by file with highlighted previews, streamed in batches           | automatic                                      | searches across files from the sidebar |
| Replace All: open tabs edited undoably and saved, closed files rewritten on disk | the Replace field behind the chevron           | replaces across files from the sidebar |
| Search scoped to one folder                                                      | right-click a folder > Find in Folder…         | none                                   |
| Scanning runs on worker threads in main, so the window never blocks              | automatic                                      | none                                   |

## Git

| Feature                                                                                        | How                                                                        | Smoke step                                                     |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Status in the tree: files tinted with M, A, U, or C; ignored paths dimmed                      | automatic in a repo; refreshes on change and on focus                      | shows git status in the tree and the branch in the status bar  |
| Folders with changes inside get a dot                                                          | automatic                                                                  | marks folders with changes inside with a dot                   |
| Branch with ahead and behind counts in the status bar                                          | automatic                                                                  | shows git status in the tree and the branch in the status bar  |
| Changes view: a checkbox row per change since HEAD                                             | third sidebar icon, `⌃⇧G`, Git > Changes                                   | lists working changes in the Changes view and opens a diff tab |
| Outside a repository the Changes icon hides and Git > Changes says so in the status bar        | automatic                                                                  | none                                                           |
| Read-only diff tab, split or unified, following unsaved edits; Enter opens the file            | click a row; `⌥⌘D`, Git > Show Changes for Active File flips file and diff | lists working changes in the Changes view and opens a diff tab |
| Image changes diff through the viewer                                                          | click an image row                                                         | none                                                           |
| Commit the checked files with a summary and description                                        | `⌘↩` in the summary box, Git > Commit…                                     | commits the checked files, then undoes the commit              |
| Undo the last commit, restoring its message                                                    | the Undo bar; Git > Undo Last Commit; right-click the commit in History    | commits the checked files, then undoes the commit              |
| One button publishes, pushes, pulls, or fetches as the branch needs; says when it last fetched | under the branch name; `⌥⌘P` Push, `⌥⌘L` Pull, Git > Fetch                 | publishes, pulls, and pushes against a local remote            |
| Background fetch every ten minutes                                                             | automatic                                                                  | none                                                           |
| Discard a change; untracked files go to the Trash                                              | right-click a row > Discard Changes… or Move to Trash…                     | none                                                           |
| Add a file, or every file with its extension, to .gitignore                                    | right-click an untracked row > Ignore File, Ignore All … Files             | none                                                           |
| Row menu: Show Changes, Open File, Reveal in Finder, Copy Path, Copy Relative Path             | right-click a row                                                          | none                                                           |
| History: the branch's commits, unpushed ones marked with an arrow                              | History tab in the Changes view, Git > History                             | lists history and opens a commit page                          |
| Commit page: message, author, files with line counts, every diff, context on expand            | click a commit                                                             | lists history and opens a commit page                          |
| Commit menu: Undo Commit…, Reset to This Commit…, Copy SHA, View on GitHub                     | right-click a commit                                                       | none                                                           |
| Switch to a local or remote branch, or create one; a dirty tree fails with a clear message     | `⇧⌘B`, Git > New Branch…, or `@` in the command bar                        | none                                                           |
| Open on GitHub, Create Pull Request for the current branch                                     | `⌥⌘G`, Git menu                                                            | none                                                           |
| Git errors land in the status bar as one sentence; credentials are git's own, nothing stored   | automatic                                                                  | none                                                           |

## Viewers and previews

| Feature                                                                                                      | How                                                                                  | Smoke step                                             |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Images open in a viewer, fit to the pane, click for actual size                                              | click an image                                                                       | shows an image in a viewer                             |
| PDFs open in Chromium's viewer                                                                               | click a PDF                                                                          | shows a PDF in Chromium's viewer                       |
| Viewers reload when the file changes on disk                                                                 | automatic                                                                            | none                                                   |
| Markdown preview in the same tab, sanitized, fences highlighted by Shiki                                     | `⇧⌘V`, View > Toggle Preview, the Preview/Edit button in the status bar              | toggles a Markdown preview in the same tab             |
| Relative images and links resolve inside the app; links to other files open them                             | click in the preview                                                                 | toggles a Markdown preview in the same tab             |
| Anchor links scroll to GitHub-style heading ids                                                              | click a `#section` link                                                              | toggles a Markdown preview in the same tab             |
| Markdown live preview: markup hides away from the cursor, checkboxes toggle, images and code render in place | `⌥⌘V`, View > Toggle Live Preview, the Live button in the status bar, or the setting | edits Markdown in live preview, with the markup hidden |
| MDX in live preview: imports, exports, JSX, and `{expressions}` show as tsx-colored code                     | open an `.mdx` file with live preview on                                             | shows the React parts of MDX as code in live preview   |
| SVGs open as text (XML) with a preview of the buffer in the same tab                                         | `⇧⌘V`, View > Toggle Preview, the Preview/Edit button in the status bar              | opens an SVG as text and toggles its preview           |

## Settings

Settings that drive a behavior listed elsewhere (autosave, save on focus
change, format on save) sit with that behavior.

| Feature                                                         | How                    | Smoke step                                                                        |
| --------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------- |
| A Settings tab over one settings.json you can also edit by hand | `⌘,`, File > Settings… | changes a setting in the Settings tab and it reaches settings.json and the editor |
| Font size and family                                            | Settings               | changes a setting in the Settings tab and it reaches settings.json and the editor |
| Word wrap and the column it wraps at (20 to 500, default 80)    | Settings               | changes a setting in the Settings tab and it reaches settings.json and the editor |
| Minimap                                                         | Settings               | none                                                                              |
| Tab size, spaces or tabs, and detection from the file           | Settings               | none                                                                              |
| Trim trailing whitespace, insert final newline                  | Settings               | none                                                                              |
| Diff style, split or unified                                    | Settings               | none                                                                              |

## Command line

Help > Install 'hypertext' Command in PATH (or `hypertext --install`) puts
the command on the PATH. It talks to the running app over a socket and starts
the app when nothing answers.

| Feature                                                               | How                           | Smoke step                                                      |
| --------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------- |
| Open a folder in the window showing it, else a new window             | `hypertext .`                 | opens folders and files from the command line, with line:column |
| Open a file at a line and column, in the window whose folder holds it | `hypertext src/a.ts:42:7`     | opens folders and files from the command line, with line:column |
| A path that does not exist yet becomes a buffer created on save       | `hypertext notes.md`          | creates a file that does not exist yet from the command line    |
| Read standard input into an untitled buffer                           | `git diff \| hypertext -`     | reads standard input into an untitled buffer                    |
| Hold the terminal until the tab closes, for core.editor               | `hypertext --wait file.txt`   | --wait keeps the command running until the tab closes           |
| Select the file in the sidebar                                        | `hypertext --reveal file.txt` | opens folders and files from the command line, with line:column |
| Usage                                                                 | `hypertext --help`            | none                                                            |

## Default editor

Help > Make hypertext the Default Editor… (or `hypertext --default`) tells
macOS to open the kinds of file the editor highlights in hypertext: plain
text, Markdown, and every extension in `DEFAULT_EDITOR_EXTENSIONS`
(`src/main/defaultEditor.ts`), which keeps in step with the languages in
`src/renderer/src/lib/monaco.ts`. HTML stays with the browser and files with
no extension are left alone. Finder's Get Info > Open with > Change All is
the way back. It cannot be smoke tested: it changes the machine's defaults.

| Feature                                                             | How                                                             | Smoke step |
| ------------------------------------------------------------------- | --------------------------------------------------------------- | ---------- |
| Make hypertext the default for the kinds of file it edits           | Help > Make hypertext the Default Editor…, confirms first       | none       |
| Say which kinds are already hypertext's, and which stayed elsewhere | the status bar afterwards; `hypertext --default` exits 1 if any | none       |
| Win any text type nothing else has claimed, without asking          | automatic once installed (`LSHandlerRank: Default`)             | none       |

## Help and the window

| Feature                                                                                  | How                                | Smoke step                                        |
| ---------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------- |
| Menus, shortcuts, the palette, the cheat sheet, and keycap hints from one list           | `src/shared/commands.ts`           | runs a command from the > palette                 |
| Keyboard shortcuts sheet                                                                 | `⇧⌘/`, Help > Keyboard Shortcuts   | shows and dismisses the keyboard shortcuts sheet  |
| Keycap hints and an Open Folder button on the empty screen                               | automatic with no folder or no tab | none                                              |
| Sidebar and editor as inset panels on a window tinted from the theme                     | automatic                          | switches to a light theme and recolors the chrome |
| Status bar notices for skips and errors: format skipped, binary refused, git said no     | automatic                          | refuses a binary file with a status bar notice    |
| A different Dock icon for development runs                                               | automatic when unpackaged          | none                                              |
| The renderer runs sandboxed; every file operation is checked against its window's folder | automatic                          | none                                              |
| Settings changed in one window apply in the others                                       | automatic                          | none                                              |

## Left out on purpose

- Extensions and a plugin API. The point is a small editor; open source
  packages do the heavy lifting and the code here is glue.
- Line-level partial commits and stash. `agent_docs/borrowed-github-desktop.md`
  says what they would take and why they wait.
- Tree virtualization and sticky folder headers. `agent_docs/borrowed.md`.
