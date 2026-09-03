# Building, running, and verifying

## Commands

| Command               | What it does                                                 |
| --------------------- | ------------------------------------------------------------ |
| `npm run dev`         | Vite dev server with HMR plus an Electron window             |
| `npm run build`       | Typecheck (both tsconfigs) then production build into `out/` |
| `npm start`           | Launch the last production build (`electron-vite preview`)   |
| `npm run typecheck`   | `tsc --noEmit` for node and web tsconfigs                    |
| `npm run lint`        | ESLint (TypeScript, React, hooks, prettier)                  |
| `npm run format`      | Prettier over the repo                                       |
| `npm run build:mac`   | Package a `.dmg`/`.app` with electron-builder into `dist/`   |
| `npm run install:mac` | `build:mac`, then replace `/Applications/hypertext.app`      |

Open a folder from the command line with `electron . <dir>` or, after
`npm run build`, `npx electron out/main/index.js <dir>`.

## Verifying a change

Typecheck and lint catch most mistakes, but the editor only proves itself in
a window. `scripts/smoke.mjs` launches the **built** app with Playwright and
drives it through 42 steps (tree with keyboard navigation, reveal, folded
folder chains and drag-to-move, tabs and the tab menu, context-menu
create/rename/delete, edit and save, untitled buffers and Save As, the
indentation menu, the Settings tab and autosave, files changing on disk, git
tints, command bar, Open Recent and Open File, search and Replace All,
splits, tab dragging and sashes, themes, binary refusal, OS open-file, hot
exit across a relaunch),
failing on any renderer error:

```bash
npm run build
npm run smoke                       # uses a temp copy of scripts/fixture
node scripts/smoke.mjs <folder> [screenshot-dir]   # or a folder of your own
```

It writes screenshots (`01-folder.png` ...) to the screenshot dir (default
`out/smoke`). Look at them. A folder you pass in gets a `smoke-edit.txt`
written into it, so use a scratch copy, not a real project. The script
expects the folder to contain `src/index.ts`, `src/components/Greeting.tsx`,
a `package.json`, and optionally a binary `blob.bin` with a null byte;
`scripts/fixture` has all of these plus a few other file types. The temp copy
is turned into a git repo with one commit so the git steps have a branch and
an untracked file to check. The dirty-file step relies on the watcher: it
writes a file to disk and waits for the tree to show it without a refresh.

The app launched by the script gets `HYPERTEXT_USER_DATA` pointed at a temp
directory, so it never sees or changes the real `lastFolder`/`theme`
settings, `HYPERTEXT_AUTO_CONFIRM=1` so native confirmations (delete,
replace all) answer yes, and `HYPERTEXT_SAVE_AS_PATH` to answer the Save As
dialog. See `agent_docs/testing.md` for the full driving manual. Native context menus cannot be clicked by
Playwright; the script sends the same `context-action` messages main would.
Its folder argument is read by `pathFromArgv()` in `src/main/index.ts`, which
skips Electron switches like `--inspect`.

To poke at the app ad hoc, copy the launch/waitForSelector/evaluate pattern
from the script into a throwaway `.mjs` inside the repo (it must sit where
`playwright-core` resolves, e.g. `out/`). Renderer console output is not
printed to the terminal by default; set `ELECTRON_ENABLE_LOGGING=1` to see it.

## Continuous integration

`.github/workflows/ci.yml` runs typecheck, lint, build, and the smoke test on
every push and pull request. It uses an Ubuntu runner with Electron under
`xvfb-run`; the smoke script adds `--no-sandbox` when `CI` is set because
GitHub's Ubuntu images block Chromium's sandbox. Smoke screenshots are
uploaded as a workflow artifact, so a red run still leaves pictures to look
at. macOS runners were avoided on purpose: on a private repo they bill at ten
times the Linux rate.

## What ships

electron-builder packs `out/`, `resources/`, and production `dependencies`.
Everything the renderer uses (Monaco, Shiki, react-feather, fuzzysort,
React) is bundled into `out/renderer` at build time, so those packages live
in `devDependencies`; only what main requires at runtime (`ignore`,
`picomatch`, `@electron-toolkit/utils`) is a dependency. Keep it that way:
one misplaced package can add 100 MB to `app.asar`. `out/main` is unpacked
from the asar so the search worker thread can load its script.

The renderer runs sandboxed (`sandbox: true`). A preload in that mode can
use `contextBridge`, `ipcRenderer`, `webUtils`, and a trimmed `process`
(`platform` is there); it cannot `require` Node modules.

## Releases

`electron-builder.yml` publishes to GitHub Releases for the repo named in
`package.json`. `npm run build:mac` builds locally; add `--publish always` and
a `GH_TOKEN` to upload. The app is not signed or notarized, so downloads will
trip Gatekeeper until an Apple Developer ID is configured.

## App icon

`build/icon.svg` is the source: a #94dbff rounded square on the macOS icon
grid with the Feather "code" chevrons in white. Regenerate every derived file
with:

```bash
node scripts/make-icons.mjs
```

It renders the SVG with Electron (transparent window, device scale factor 2),
then writes `build/icon.png` (1024), `build/icon.icns` via `iconutil`,
`build/icon.ico` packed from PNGs, and `resources/icon.png` (512). macOS only
because of `sips` and `iconutil`. In development the Dock icon is set from
`resources/icon.png` in `src/main/index.ts`; packaged builds use the icns/ico.

## Measuring performance

`npm run perf boot` launches the built app three times and prints time to
React mount, tree, and first highlighted file plus memory. `npm run perf
folder <dir>` opens a folder and times the tree, index readiness, a command
bar query, and a folder-wide search. `npm run perf profile` CPU-profiles a
renderer reload and lists the hottest functions. Compare runs on the same
machine; numbers move 5 to 10 percent between runs.

## Gotchas already hit

- Apps launched from the Dock inherit macOS's default limit of 256 open file
  descriptors (`launchctl limit maxfiles`). chokidar opened one `fs.watch`
  per directory, so any project with a few hundred folders hit EMFILE, and
  the error handler's `console.error` then crashed main with EPIPE because a
  Dock-launched app has no stdout. Hence one recursive `fs.watch` and
  `src/main/log.ts`, which swallows stream errors.
- Menu accelerators only fire for keys the page leaves unhandled (Electron
  hands unhandled key events to the menu). Chromium treats Cmd+B, Cmd+I and
  Cmd+U as editing commands inside Monaco's edit surface and reports them
  handled, so `Cmd+B` never reached View > Toggle Sidebar while typing. Such
  keys need a page-level `keydown` handler that calls `preventDefault` and
  runs the command itself (see the Cmd+B effect in `App.tsx`).
- Global git options (`--no-optional-locks`) go before the subcommand.
  `git status --no-optional-locks` is an unknown option and fails silently
  into `repo: false`.

- Monaco renders spaces in `.view-line` as non-breaking spaces, so text
  matching against editor DOM must use `\u00a0` or avoid spaces. The smoke
  test reads `.line-numbers.active-line-number` for the cursor line instead.
- `git rev-parse --show-toplevel` resolves symlinks; on macOS `/var/...`
  becomes `/private/var/...`. Compare real paths or every temp folder looks
  like a non-repo.
- HTML5 drag and drop works under Playwright's `page.dragAndDrop` in
  Electron; the smoke test uses it for tab drops. The drop overlay only
  exists while `dragging` state is set (from the tab's `dragstart`), so the
  target selector is the always-present `.editor-group .editor` beneath it.
- A tree mapper that recurses into its own replacement node loops forever:
  `mapNode` in `lib/layout.ts` is post-order for that reason.
- Playwright locators are strict: once the sidebar had two `.sidebar-body`
  elements (tree and search), `locator('.sidebar-body')` threw. Use
  `:not([hidden])` or a more specific class.
- Electron menu accelerators can use `/` (`CmdOrCtrl+Shift+/` is the cheat
  sheet). `CmdOrCtrl+/` would shadow Monaco's toggle-comment.
- electron-vite leaves the renderer unminified unless `build.minify` is set
  in `electron.vite.config.ts`. Minified, the assets drop from 37 MB to
  24 MB and boot gets faster by tens of milliseconds of parse.
- The Content-Security-Policy in `src/renderer/index.html` must allow
  `'wasm-unsafe-eval'` (Shiki), `worker-src 'self' blob:` (Monaco workers) and
  `font-src data:` (Monaco's codicon font). Tighten it and highlighting
  silently stops.
- `react-hooks` v7 rules are on. Calling a state-setting function
  synchronously inside `useEffect` is an error; do it inside a promise
  callback (see the boot effect in `App.tsx`) or an event handler.
- `react-refresh/only-export-components` means component files export only
  components. Helpers go in `src/renderer/src/lib/`.
- `scripts/` is excluded from ESLint because the TypeScript rules would demand
  return types on plain JavaScript.
