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

The app menu (`src/main/menu.ts`) is the only way "Open Folder", "Save" and
"Refresh Folder" are triggered, including their keyboard shortcuts. The
sidebar itself has no buttons. Menu clicks send a
`menu-action` message to the renderer, which `App.tsx` subscribes to through
`window.api.onMenuAction`. Menu items carry stable `id`s (`open-folder`,
`save`, `refresh`) so `scripts/smoke.mjs` can click them.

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
  Monaco `ITextModel` per absolute path. Models are never disposed until a
  different folder is opened, so switching files keeps undo history and
  unsaved edits.
- Dirty tracking compares the model's `getAlternativeVersionId()` against the
  id recorded at load or save. React reads it via `useSyncExternalStore`.
- The file tree (`components/FileTree.tsx`) loads directory contents lazily on
  expand and holds them in component state. Refresh Folder bumps a `key` on
  the tree to throw all of that away.
- Settings persist in `localStorage` under the `hypertext.` prefix through
  `lib/storage.ts`: `theme` and `lastFolder`.

There is no file watcher. External changes are not detected until Refresh, and
a file changed on disk will be overwritten on Save.

## Window

macOS uses `titleBarStyle: 'hiddenInset'`, so there is no title bar. The
sidebar starts with an empty 38px drag strip (`.sidebar-drag`, shown only
under the `.is-mac` class) that sits behind the traffic lights, and the folder
name is its own full-width row below that, allowed to wrap. Other platforms
get a normal title bar and no strip.
