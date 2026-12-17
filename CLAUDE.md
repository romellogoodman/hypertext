# hypertext

A small Electron text editor in the shape of VS Code's core: open a folder
(one per window, as many windows as you like), browse it in the sidebar,
edit in Monaco with real TextMate highlighting and Shiki's bundled themes,
with tabs and split panes, a Cmd+P command bar, search across files, and
git status in the tree. A Changes view in the
sidebar commits, pushes, pulls, switches branches, and shows history, with
read-only diffs rendered by `@pierre/diffs`. Prettier formats a file on
`⇧⌥F` or, if asked, on save. Images and PDFs open in a viewer, Markdown
and SVG have a preview, and Markdown can be edited in a CodeMirror live
preview that hides its markup away from the cursor. No extensions; the only settings are one
JSON file with a small form over it (`Cmd+,`).

## Why it looks like this

The point is simplicity. Open source packages do the heavy lifting (Monaco
for editing, Shiki for grammars and themes, electron-vite for the toolchain)
and the code here is glue. Before adding a feature, ask whether a small
editor needs it; the owner decides scope from short numbered proposals. Every
command lives in one list (`src/shared/commands.ts`) that builds the menus,
the shortcuts, the command palette, and the cheat sheet. `FEATURES.md` lists
every feature once, by area, with the smoke step that proves it; a change
that adds or removes a feature updates its row.

## Stack and layout

Electron 45, electron-vite, React 19, TypeScript, npm. Three contexts:

- `src/main/` runs in Node: window, menus, the tree's context menu,
  filesystem, IPC handlers, search, and the workspace (folder watcher, file
  index, git status) that pushes events. `src/shared/search.ts` holds the
  regex semantics both sides share.
- `src/preload/` exposes `window.api` to the renderer. Nothing else crosses.
- `src/renderer/src/` is the React app. It has no Node access. Open files
  live in editor groups arranged by `lib/layout.ts` (a pure split tree).
- `src/shared/types.ts` holds the types both sides share (`HypertextApi`).

The renderer never touches the filesystem directly. New file operations go in
`src/main/fs.ts`, through `assertInsideRoot`, then into `HypertextApi`. The
viewers' `hypertext-file:` scheme (`src/main/viewerProtocol.ts`) is the one
other way bytes reach the renderer, behind the same check.

Read the relevant doc before working in an area:

- `agent_docs/architecture.md`: IPC flow, workspace events, paths from the
  OS, files changing on disk, context menu, search, security boundary,
  renderer state (buffers, split layout, tree, command bar), window chrome.
- `agent_docs/editor_and_themes.md`: Monaco, the lazy Shiki bridge, adding
  languages and themes.
- `agent_docs/building_and_running.md`: commands, packaging, CI, gotchas hit.
- `agent_docs/borrowed.md`: what the sidebar tree took from `@pierre/trees`,
  what it left, and how to clone that repo for more.
- `agent_docs/borrowed-github-desktop.md`: the git rules and flows taken
  from GitHub Desktop's source, what was left (partial commits, stash), and
  the git quirks `src/main/git.ts` honors.
- `agent_docs/testing.md`: how the app is driven under Playwright, the
  automation hooks, and how to write a probe for something new.

## Verifying changes

```bash
npm run typecheck && npm run lint   # fast, catches most mistakes
npm run build && npm run smoke      # launches the real app, edits, saves, screenshots
npm run perf:check                  # work counts against perf-baseline.json (after build)
```

The smoke test is the only proof the editor works. Run it after touching the
renderer, the IPC surface, or Monaco/Shiki setup, and look at the screenshots
it writes to `out/smoke/`. `npm run dev` gives a live window with HMR;
`npm run install:mac` refreshes the copy in /Applications.

`npm run perf:check` counts work the app does on the fixture (functions run
at boot, React commits, DOM mutations, style recalcs and layouts while
typing, bytes loaded) and compares each count with `perf-baseline.json`,
which only goes down. Run it after the smoke when a change touches the
renderer, Monaco or Shiki setup, or dependencies. It fails naming any count
that went up. A count that went down is written into the baseline for you:
that is a win, so commit `perf-baseline.json` with the change that earned
it. A deliberate increase (a new language, a new dependency) is accepted
with `npm run perf:check -- --update`; say why in the commit. The counts are
described in `agent_docs/testing.md`.

Development happens on macOS. Other platforms are untested.
