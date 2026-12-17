# hypertext

A small text editor for macOS, built from the pieces behind VS Code's core:
Monaco for editing, Shiki for syntax highlighting and themes, and Electron for
the window. It opens a folder, lets you edit it in tabs and split panes, and
handles everyday git. It has no extensions and only a handful of settings.

This is a personal project, shared as is. It doesn't take issues or pull
requests, but you're welcome to fork it.

## Features

- **Folder tree** that follows changes on disk and shows git status
- **Tabs and split panes**, remembered for each folder
- **Command bar** (`⌘P`) for finding files, going to a line (`:42`), running
  commands (`>`), switching folders (`~`) and switching branches (`@`)
- **Search and replace across files** (`⇧⌘F`), with regex and globs
- **Git**: stage, commit, undo, push, pull, switch branches and browse history,
  with read-only diffs
- **Syntax highlighting** for about 30 languages, and every theme Shiki ships
- **Prettier formatting** (`⇧⌥F`), and optionally on save
- **Previews** for Markdown and SVG, plus image and PDF viewers
- **Markdown live preview** (`⌥⌘V`): edit with the markup hidden away from the
  cursor, as in Obsidian. In MDX, the React parts show as colored code
- **Hot exit**: quit with unsaved work and it's back next time
- **Multiple windows**, one folder each, restored on launch

[FEATURES.md](FEATURES.md) lists every feature. Help > Keyboard Shortcuts
(`⇧⌘/`) lists every shortcut.

## Install

There are no prebuilt downloads. Build it from source with Node 20.19 or newer:

```bash
git clone https://github.com/romellogoodman/hypertext.git
cd hypertext
npm install
npm run install:mac    # builds the app and copies it to /Applications
```

To get a `.app` and `.dmg` in `dist/` without installing, run
`npm run build:mac` instead.

## Basics

| To                     | Press                                        |
| ---------------------- | -------------------------------------------- |
| Open a folder          | `⌘O`                                         |
| Find a file            | `⌘P`                                         |
| Run any command        | `⇧⌘P`                                        |
| Search in files        | `⇧⌘F`                                        |
| See changes and commit | `⌃⇧G`, write a summary, then `⌘↩`            |
| Split the editor       | `⌘\`, or drag a tab to an edge               |
| Toggle the sidebar     | `⌘B`                                         |
| Settings               | `⌘,`                                         |
| Change the theme       | The picker at the bottom right of the window |

Right-click a file in the tree to create, rename, delete or reveal it.

## Command line

Choose Help > Install 'hypertext' Command in PATH, then:

```bash
hypertext .                  # open this folder
hypertext src/index.ts:42    # open a file at a line
git diff | hypertext -       # open standard input in a new tab
hypertext --wait file.txt    # wait until the tab closes
```

To use it as your git editor, run
`git config --global core.editor "hypertext --wait"`. Run `hypertext --help`
to see every option.

## Development

```bash
npm run dev          # live window with hot reload
npm run typecheck    # TypeScript
npm run lint         # ESLint
npm run build        # production build into out/
npm run smoke        # drive the built app end to end (takes over the screen for about a minute)
npm run perf:check   # check the work the app does against perf-baseline.json
```

The code is split into three parts. `src/main/` runs in Node and handles the
window, menus, files, search and git. `src/preload/` is the bridge between the
two sides. `src/renderer/src/` is the React app. Notes for coding agents are in
`CLAUDE.md` and `agent_docs/`.

## License

MIT. Third-party code is credited in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
