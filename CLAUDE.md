# hypertext

A small Electron text editor: open a folder, browse it in the left sidebar,
edit files in Monaco (VS Code's editor) with real TextMate highlighting and
any of Shiki's bundled VS Code themes. That is the whole product.

## Why it looks like this

The point is simplicity. Open source packages do the heavy lifting (Monaco
for editing, Shiki for grammars and themes, electron-vite for the toolchain)
and the code here is glue. Before adding a feature, ask whether a single-file
editor needs it. There are no extensions and no settings UI, and that is on
purpose. Every command lives in one list (`src/shared/commands.ts`) that
builds the menus, the shortcuts, the command palette, and the cheat sheet.

## Stack and layout

Electron 39, electron-vite, React 19, TypeScript, npm. Three contexts:

- `src/main/` runs in Node: window, menus, filesystem, IPC handlers, search,
  and the workspace (folder watcher, file index, git status) that pushes
  events. `src/shared/search.ts` holds the regex semantics both sides share.
- `src/preload/` exposes `window.api` to the renderer. Nothing else crosses.
- `src/renderer/src/` is the React app. It has no Node access. Open files
  live in editor groups arranged by `lib/layout.ts` (a pure split tree).
- `src/shared/types.ts` holds the types both sides share (`HypertextApi`).

The renderer never touches the filesystem directly. New file operations go in
`src/main/fs.ts`, through `assertInsideRoot`, then into `HypertextApi`.

Read the relevant doc before working in an area:

- `agent_docs/architecture.md`: IPC flow, workspace events, security
  boundary, renderer state, command bar, git decorations.
- `agent_docs/editor_and_themes.md`: Monaco, Shiki, adding languages/themes.
- `agent_docs/building_and_running.md`: commands, smoke test, gotchas hit.

## Verifying changes

```bash
npm run typecheck && npm run lint   # fast, catches most mistakes
npm run build && npm run smoke      # launches the real app, edits, saves, screenshots
```

The smoke test is the only proof the editor works. Run it after touching the
renderer, the IPC surface, or Monaco/Shiki setup, and look at the screenshots
it writes to `out/smoke/`. `npm run dev` gives a live window with HMR.

Development happens on macOS. Other platforms are untested.
