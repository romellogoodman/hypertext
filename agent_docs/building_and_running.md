# Building, running, and verifying

## Commands

| Command                 | What it does                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `npm run dev`           | Vite dev server with HMR plus an Electron window                                              |
| `npm run build`         | Typecheck (both tsconfigs) then production build into `out/`                                  |
| `npm start`             | Launch the last production build (`electron-vite preview`)                                    |
| `npm run typecheck`     | `tsc --noEmit` for node and web tsconfigs                                                     |
| `npm run lint`          | ESLint (TypeScript, React, hooks, prettier)                                                   |
| `npm run format`        | Prettier over the repo                                                                        |
| `npm run build:mac`     | Package a `.dmg`/`.app` with electron-builder into `dist/`                                    |
| `npm run install:mac`   | `build:mac`, then `scripts/install-mac.mjs`: replace the app, install the `hypertext` command |
| `npm run cli -- <args>` | The `hypertext` command against the dev build (`npm run build` first)                         |

Open a folder from the command line with `electron . <dir>`. The app goes in
`/Applications`, or in `~/Documents` when that cannot be written to (the
script says which). The installed `hypertext` command points at whichever
copy was installed last; `install:mac` rewrites it after replacing the app.

## Verifying a change

Typecheck and lint catch most mistakes, but the editor only proves itself in
a window. `scripts/smoke.mjs` launches the **built** app with Playwright and
drives every feature, failing on any renderer error:

```bash
npm run build
npm run smoke                       # uses a temp copy of scripts/fixture
node scripts/smoke.mjs <folder> [screenshot-dir]   # or a folder of your own
```

It writes screenshots to `out/smoke`. Look at them. A folder you pass in
gets files written into it, so use a scratch copy; it must contain what
`scripts/fixture` has. `agent_docs/testing.md` is the manual for driving
the app, including the environment hooks the script sets.

## Continuous integration

`.github/workflows/ci.yml` runs typecheck, lint, build, and the smoke test on
every push and pull request. It uses an Ubuntu runner with Electron under
`xvfb-run`; the smoke script adds `--no-sandbox` when `CI` is set because
GitHub's Ubuntu images block Chromium's sandbox. Smoke screenshots are
uploaded as a workflow artifact, so a red run still leaves pictures to look
at. macOS runners were avoided on purpose: on a private repo they bill at ten
times the Linux rate.

## The toolchain

Vite 8 bundles with Rolldown (Rust), which is what makes the renderer build
take about 3 seconds instead of the 17 that Rollup needed for Monaco, its
five language workers, and Shiki's grammar chunks. electron-vite 6 is the
version that supports Vite 8 and is pinned to a beta until it ships; bump it
when a release appears. Two things to know before touching these versions:

- `@vitejs/plugin-react` stays on 5.x. Version 6 drops the `babel` option
  and silently ignores it, so the React Compiler stops running (the output
  loses its compiler-runtime call and the app re-renders more). Its
  replacement is a Rust port of the compiler behind `compiler: true`, a
  different implementation from the one the lint rules match; adopt it
  deliberately, not as a side effect of an upgrade.
- `esbuild` is an explicit devDependency because Vite 8 no longer bundles
  it, and the React plugin's transform needs it. The renderer is minified by
  Vite's own minifier (`minify: true`, Oxc): `'esbuild'` left the Monaco
  workers' whitespace in, 11.3 MB against 9.5 MB.

## What ships

electron-builder packs `out/`, `resources/`, and production `dependencies`.
Everything the renderer uses (Monaco, Shiki, react-feather, fuzzysort,
React, `@pierre/diffs` for the diff and commit views, which with the
Markdown preview load as their own chunks the first time one shows) is bundled into `out/renderer` at build time, so those
packages live in `devDependencies`; only what main requires at runtime (`ignore`,
`picomatch`, `@electron-toolkit/utils`, and `prettier`, the biggest at
about 10 MB) is a dependency. Keep it that way: one misplaced package can
add 100 MB to `app.asar`. Prettier's `index.cjs` loads its ESM build with a
dynamic `import()`, which Electron resolves inside the asar; the packaged
app is where to check that still works after an Electron or Prettier bump. `out/main` is unpacked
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

`build/icon.svg` is the source: a pale blue rounded square on the macOS icon
grid (a #b6e5ff to #7fcdf8 gradient with a soft highlight over the top half)
and the Lucide "text-cursor" I-beam in #0f172a with a small drop shadow. The
gradient and shadow are deliberate: macOS adds its glass effects only to
layered icons, and a flat `.icns` next to them looks unfinished. Regenerate
every derived file with:

```bash
node scripts/make-icons.mjs
```

It renders the SVG with Electron (transparent window, device scale factor 2),
then writes `build/icon.png` (1024), `build/icon.icns` via `iconutil`,
`build/icon.ico` packed from PNGs, and `resources/icon.png` (512). macOS only
because of `sips` and `iconutil`. Packaged builds use the icns/ico.

Development runs show a different icon so a dev window and the installed app
can be told apart in the Dock and Cmd+Tab: `build/icon-dev.svg`, the same
I-beam in blueprint blue on a near-white graph-paper tile. The same script
renders it to `resources/icon-dev.png` (512), which `src/main/index.ts` sets
as the Dock icon (and the Linux window icon) on any unpackaged run: `npm run
dev`, `npm start`, and the smoke test alike. Keep the two SVGs in step; only
the palette should differ.

## Gotchas already hit

- Apps launched from the Dock inherit macOS's default limit of 256 open file
  descriptors (`launchctl limit maxfiles`). chokidar opened one `fs.watch`
  per directory, so any project with a few hundred folders hit EMFILE, and
  the error handler's `console.error` then crashed main with EPIPE because a
  Dock-launched app has no stdout. Hence one recursive `fs.watch` and
  `src/main/log.ts`, which swallows stream errors.
- Menu accelerators only fire for keys the page leaves unhandled. Chromium
  treats Cmd+B, Cmd+I and Cmd+U as editing commands inside Monaco and reports
  them handled, so such keys need a page-level `keydown` handler (see the
  Cmd+B effect in `App.tsx`).
- Global git options (`--no-optional-locks`) go before the subcommand, or
  git fails silently into `repo: false`.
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
- Electron menu accelerators can use `/` (`CmdOrCtrl+Shift+/` is the cheat
  sheet). `CmdOrCtrl+/` would shadow Monaco's toggle-comment.
- The Content-Security-Policy in `src/renderer/index.html` must allow
  `'wasm-unsafe-eval'` (Shiki), `worker-src 'self' blob:` (Monaco workers) and
  `font-src data:` (Monaco's codicon font). Tighten it and highlighting
  silently stops.
- The React Compiler lint forbids calling a state setter synchronously
  inside `useEffect`. Do it in a promise callback or a `setTimeout` (see the
  reveal effect in `FileTree.tsx`) or an event handler.
- `.sidebar-body[hidden]` and `.sidebar-body.<view>` have the same
  specificity, so a view's `display: flex` rule written after the hidden
  rule shows the view underneath whichever one is selected. Each view with
  its own display rule needs a `.sidebar-body.<view>[hidden]` rule too.
- electron-builder packs everything under `out/` except `out/smoke` and
  top-level `.png`, `.mjs`, and `.log` files there (`electron-builder.yml`).
  A throwaway probe that writes screenshots to another `out/` subdirectory
  ships them inside the asar; delete the directory before `install:mac`, or
  add it to that exclusion list.
- Launch Services quirks met while making the app the default editor
  (`src/main/defaultEditor.ts`): `.ts` is `public.mpeg-2-transport-stream`
  on macOS, so claiming it also claims MPEG-2 video, which is what every
  editor lives with. Extensions macOS does not know get `dyn.*` identifiers;
  the `dyn.ah62d4rv4ge8…` form from `UTType` works, while the shorter
  `dyn.age8…` form from `UTTypeCreatePreferredIdentifierForTag` reads fine
  but is refused (`-50`) by `LSSetDefaultRoleHandlerForContentType`. From
  JXA, C functions returning CF types need `ObjC.bindFunction` with `id`
  return types or they come back as opaque refs; the NSWorkspace methods
  need none of that, but the `UniformTypeIdentifiers` framework will not
  import, so `UTType` is reached through `NSClassFromString`.
- Git from a Dock-launched app sees the minimal PATH, so a credential
  helper installed by Homebrew (`gh`) is not found and pushes fail with an
  authentication error in the app but not in a terminal. `gitEnv()` in
  `src/main/git.ts` adds Homebrew's bin directories for that reason.
