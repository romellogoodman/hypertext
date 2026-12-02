# Testing the app by driving it

hypertext has no unit tests on purpose. What matters is whether the real
window does the right thing, so every feature is verified by launching the
built app under Playwright and operating it the way a person would: menus,
keyboard, clicks, drags, files written to disk while it runs. This file is
the manual for doing that. `scripts/smoke.mjs` is the reference
implementation; read it alongside.

## The loop

```bash
npm run build            # the smoke drives out/, not src/
npm run smoke            # temp copy of scripts/fixture, screenshots in out/smoke
npm run perf boot        # timings and memory, three warm launches
npm run perf:check       # work counts against perf-baseline.json
```

Every change to the renderer, the IPC surface, or main's workspace code gets
a smoke run and a `perf:check` run (see Counting) before it is committed.
When a step fails, look at the screenshot the previous step wrote, then
reproduce the one interaction in a throwaway probe (below) before touching
the app: many failures have been wrong assertions, not bugs.

## Launching

Playwright's Electron support launches the app straight from the build:

```js
import { _electron as electron } from 'playwright-core'
const app = await electron.launch({
  executablePath: require('electron'),
  args: [projectRoot, folder], // main reads the folder from argv
  env: { ...process.env, HYPERTEXT_USER_DATA: tmpDir, HYPERTEXT_AUTO_CONFIRM: '1' }
})
const page = await app.firstWindow()
```

- `HYPERTEXT_USER_DATA` points localStorage, `settings.json`, and
  `recent-folders.json` at a scratch directory so a run
  never sees or changes the real last folder, theme, or layouts.
- `HYPERTEXT_AUTO_CONFIRM=1` makes every native confirmation dialog answer
  yes (delete, replace all). `HYPERTEXT_SAVE_AS_PATH` answers the Save As
  dialog and `HYPERTEXT_OPEN_FILE_PATH` the Open File dialog with that path. Playwright cannot drive native dialogs at all, so
  these hooks exist only for automation and are read only in main.
- On CI (`CI` set) the smoke adds `--no-sandbox`; GitHub's Ubuntu images
  block Chromium's sandbox, and the app runs under `xvfb-run`.
- The packaged `.app` can be driven the same way by pointing
  `executablePath` at `dist/mac-arm64/hypertext.app/Contents/MacOS/hypertext`
  and passing only the folder in `args` (`npm run install:mac` moves that
  bundle to /Applications, so drive it before installing, or drive the
  installed one). Do that after packaging changes;
  the asar layout differs from `out/`.

## Operating the app

- **Commands** are menu items whose ids are the command ids in
  `src/shared/commands.ts`. Click one from the main process:
  `app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('save').click())`.
  This is more reliable than synthesizing keyboard shortcuts, which the OS
  menu may or may not intercept.
- **Several windows**: the menu sends to the focused window, which
  Playwright does not control once there are two. The smoke's `command(page,
id)` sends `menu-action` straight to a page's window through
  `app.browserWindow(page)`; use it for anything after a second window
  exists. A window the app opens on its own (a folder handed over, `hypertext
  <dir>`) is caught with `app.waitForEvent('window')` set up before the
  trigger; `app.windows()` lists the rest, and `inAnyWindow(fn)` races a
  condition across them for requests with no path to route by (`hypertext
  -`). Close one through its BrowserWindow handle and poll `app.windows()`.
- **Tab menu choices** are injected the same way with `tab-action`
  (`{ action: 'close-others', path, groupId }`); the group id is the
  `data-group` attribute on `.editor-group`.
- **Indentation menu choices** (native too) are injected as `indent-action`
  with one of `spaces-2`, `spaces-4`, `spaces-8`, `tabs`,
  `convert-to-spaces`, `convert-to-tabs`, `detect`. The status bar button is
  `.statusbar-item.indent`; the branch is a `.statusbar-item` too.
- **Formatting**: click the `format-document` menu item, or press
  `Shift+Alt+F` with the editor focused (Monaco's own binding). The fixture
  has no `.prettierrc`, so Prettier's defaults apply and formatted
  TypeScript gains semicolons and double quotes; format a file the step
  created rather than a fixture file later steps search. A file Prettier
  cannot parse puts `No formatter for <name>` in `.statusbar .notice`, and a
  syntax error puts `Format failed: ...` there.
- **Settings**: click the `open-settings` menu item, wait for
  `.settings-view`, and fill inputs by name (`input[name="fontSize"]`,
  `select[name="autosaveDelay"]`). The file lands in
  `HYPERTEXT_USER_DATA/settings.json`; poll it with a tolerant JSON parse
  and put it back to defaults at the end of the step or later steps inherit
  the change (the smoke's autosave step resets `autosaveDelay` and
  `fontSize`).
- **Context menu choices** cannot be clicked either (native). Send the
  message main would have sent: `webContents.send('context-action', { action: 'new-file', path })`
  from `app.evaluate(({ BrowserWindow }, payload) => ...)`.
- **OS hand-offs** (Dock drop, Open With) are simulated with
  `app.evaluate(({ app }) => app.emit('open-file', { preventDefault() {} }, path))`.
- **Tree rows** are located by label with `clickNode(name)` (its locator
  waits, which is how the smoke waits for the watcher to surface a new file)
  and opened with `expandNode(name)`, never `clickNode`: the active file's
  folders open on their own, and clicking an open folder closes it. Rows
  carry `data-path`, `data-dir`, and `data-expanded`; a name is split into
  `.stem` and `.ext`, so match on `.name` (`deep/a/b` for a folded chain).
  Keyboard steps focus `.sidebar-body:not([hidden])` and read
  `document.activeElement`. Moving a file is `source.dragTo(folderRow)`; the
  drop is real, so check the disk.
- **Typing into Monaco**: click `.monaco-editor .view-lines` first, then
  `page.keyboard`. Undo is `Meta+z` on macOS and `Control+z` elsewhere.
- **Drag and drop** works with `dragTo` and `page.dragAndDrop`. For a split,
  the drop overlay only exists while a drag is in flight, so target the
  always-present `.editor-group .editor` beneath it. For a merge, target a
  tab element, not a strip offset: the strip scrolls once it overflows, which
  happens on CI's smaller window first. Sashes are dragged with
  `page.mouse.move/down/move/up`.
- **Files changing outside the app**: just write them with `fs` from the
  test; the watcher is real.
- **Git**: `copyFixture()` turns the temp folder into a repo with one commit
  and a local `user.name`/`user.email`, so the branch and untracked tints
  have something to show and the app's own commits work on CI. Open the
  Changes view with the `show-changes` menu item and wait for
  `.changes-view`; rows are `.change-row` with `.change-name`, a checkbox,
  and `.git-letter`, and `.change-open` inside a row opens its diff tab.
  `.commit-summary-input`, `.commit-description`, and `.commit-button` are
  the commit box; `.undo-bar button` undoes. History is the second
  `.changes-tabs button`; commits are `.commit-row` and open a commit page
  (`.commit-view`, `.commit-title`, `.commit-file`). The sync button is
  `.sync-button` with its label in `.sync-label`. Context-menu choices are
  injected like the tree's:
  `webContents.send('change-action', { action: 'discard', path: 'src/a.ts' })`
  and `webContents.send('commit-action', { action: 'undo', sha })`. Check
  the repository itself with `git` from the test, as the smoke does after
  committing. A local bare repository added as `origin`
  exercises publish, fetch, pull, and push without a network; the sync
  label says which one the button will do.

## Relaunching

`launchApp()` in the smoke returns `{ app, page }` and can be called again
after a quit; the hot exit step does exactly that. Quit through Electron so
the close flush runs: `app.evaluate(({ app }) => app.quit())`, then await
`app.waitForEvent('close')` before launching again with the same
`HYPERTEXT_USER_DATA`, which holds the backups (`backups/*.json`), the
layout, settings, and `open-windows.json`; relaunching with the fixture on
argv skips that session file, so one window comes back. Backups appear about half a second after a buffer turns
dirty; poll the directory rather than waiting a fixed time.

## The command line

The smoke runs the real CLI entry the way the installed script does:
`ELECTRON_RUN_AS_NODE=1 <electron> out/main/cli.js --app-dir <projectRoot>
<args>` with the same `HYPERTEXT_USER_DATA` as the app, so it finds the
app's socket. `--app-dir` only matters on a cold start (it launches
`electron <projectRoot>`); in the smoke the app is already up. Standard
input goes through `child.stdin.end(text)`. A `--wait` call is a promise
that must still be pending after the tab opens and resolve after
`close-tab`; race it against a timeout rather than awaiting it outright.

## Known noise

The smoke fails on any renderer `console.error` except one: Monaco's
"Unexpected error during occurrence request ... reading 'modelInfo'". The
word highlighter keeps one static query for all editors, awaits a model
reference, then reads the query without re-checking it; a cursor or focus
change during that await nulls it. Monaco catches and logs the error itself.
It shows up with several editor groups or quick focus changes and is filtered
in `scripts/smoke.mjs`. Anything else that appears there is a real problem.

## Reading state back

- Prefer DOM the app renders for people: `.tab.active .tab-name`,
  `.statusbar .branch`, `.search-status`, `.tab.conflict`, `.node.git-untracked`.
- Viewers: an image is `.image-viewer img` (wait for `naturalWidth`) with
  its size in `.viewer-caption`; a PDF is `.pdf-frame`, whose contents
  Playwright cannot read, so check the screenshot; the Markdown preview is
  `.markdown-body`, toggled with the `toggle-preview` menu item or the
  status bar's `.preview-toggle` button, its fences carry `pre.shiki`
  once highlighted, and its headings carry GitHub-style ids (`#the-end`);
  an SVG's preview is `.image-viewer.vector img`, behind the same toggle.
- Diffs render into shadow DOM. A diff tab has drawn when
  `document.querySelector('.diff-file').shadowRoot.querySelectorAll('[data-line]')`
  is not empty; a commit page's diffs live under `.commit-view` the same
  way. Playwright's text locators do not see inside a shadow root, so read
  `shadowRoot.textContent` from `page.waitForFunction`. The status bar's
  `.language` reads `Diff` or `Commit` for those tabs, and a diff tab's name
  is `<file> (changes)`.
- Monaco specifics: the cursor line is
  `.line-numbers.active-line-number`; a selection exists when
  `.monaco-editor .selected-text` does; tokenization has happened when
  `.view-line span[class*="mtk"]` shows several distinct classes.
- Monaco renders spaces as non-breaking spaces (` `). Either match a
  single word or normalize before comparing.
- `page.on('pageerror')` and `console` errors are collected for the whole
  run and asserted empty at the end. A renderer crash shows up there first.
- Playwright locators are strict: a selector that matches two elements
  throws. Scope with `:not([hidden])` or a more specific class.

## Throwaway probes

For anything the smoke does not cover, write a ten-line `.mjs` in `out/`
(gitignored, and where `playwright-core` resolves), launch, do the one
thing, print what you see, close. Examples that paid off: printing
`allTextContents()` of the tabs after a menu click, dumping the DOM around
Monaco's current-line overlay, attaching a CDP session
(`page.context().newCDPSession(page)`) for `Profiler.start/stop`,
`Performance.getMetrics`, or `HeapProfiler.collectGarbage` before reading
`performance.memory`. `scripts/perf.mjs` grew out of those probes.

## Measuring

`npm run perf boot` reports time to React mount, tree, and first highlighted
file, plus heap and per-process RSS, over three warm launches. `npm run perf
folder <dir>` opens a real folder and times the tree, index readiness (it
polls Cmd+P until results appear), a five-keystroke query, and a folder-wide
search. `npm run perf profile` CPU-profiles a renderer reload and prints the
hottest functions by self time, grouped by chunk. Run before and after a
change on the same machine; numbers wander 5 to 10 percent between runs, so
only trust differences bigger than that.

The perf windows come up without taking focus: `launch()` preloads
`scripts/perf-no-focus.cjs` into main, which swaps `show()` for
`showInactive()`, makes `focus()` a no-op, and turns off Chromium's
throttling of hidden windows. Playwright's input goes over CDP and needs no
OS focus. The smoke does not do this yet and still comes to the front.

## Counting

Timings are too noisy to gate a change on. `npm run perf:check` gates on
counts instead: work the app does on the fixture that comes out the same on
every run. Each count has a baseline in `perf-baseline.json` that only goes
down, a ratchet, so a change can be tried, checked, and kept or thrown away
without judging noise.

| Count                | What it is                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `bootFunctions`      | renderer functions that ran at least once, reload to settled window (V8 precise coverage) |
| `bootCommits`        | React commits over the same stretch                                                       |
| `openCommits`        | React commits opening `src/index.ts` until Shiki has colored it                           |
| `typingCommits`      | React commits for 20 keystrokes into that clean buffer                                    |
| `typingMutations`    | DOM mutation records (MutationObserver) for those keystrokes                              |
| `typingStyleRecalcs` | style recalculations for those keystrokes (`Performance.getMetrics`)                      |
| `typingLayouts`      | layouts for those keystrokes                                                              |
| `loadedBytes`        | size on disk of the `out/renderer` files the window loaded by the end                     |
| `rendererBytes`      | size on disk of all of `out/renderer`                                                     |

How a run gets the same numbers each time (`measureCounts()` in
`scripts/perf.mjs`):

- One launch on a fresh fixture copy. Boot is measured over a reload, so a
  React DevTools stand-in (`__REACT_DEVTOOLS_GLOBAL_HOOK__`, which
  production react-dom reports every commit to) and coverage are in place
  before the first script runs.
- The renderer runs at a twelfth of its speed for boot
  (`Emulation.setCPUThrottlingRate`). At full speed, whether main's git and
  tree replies beat the renderer's own startup decides a few of Monaco's
  option-change handlers and one React commit, and a fast machine goes both
  ways. Throttled, main always wins. It was 4x until a machine busy with
  other work slowed main as well and the race came back; 12x held there.
- The file opens through the Open File command (`HYPERTEXT_OPEN_FILE_PATH`),
  so no mouse hovers anything. The keys are Enter and `// nineteen keys ok`
  at the end of line 1, two animation frames apart, and the typing window
  closes on the last frame, before Monaco's cursor animation starts.

- Pointer events are dropped in the page before any handler sees them. The
  window can open under the real pointer, and a mousemove over it ran
  React's and Monaco's mouse handlers: 25 more boot functions on the runs
  where it happened, which looked like a stale baseline.

`perf:check` does one run, and up to two more when a count reads high: noise
mostly adds work (a timer or reply landing inside a window on a busy machine),
so the lowest reading of each count stands. A count still above its baseline
fails, and the output names it with both values. `PERF_DUMP=<path prefix>`
writes the names of the boot functions each run counted, to diff a high run
against a low one. A count below its baseline is measured once more, since
now and then a run does less by luck, and if it holds it is written into the
file and reported as lowered: commit that with the change, it is the win. A
deliberate increase (a new language or theme grows `rendererBytes`, a new
dependency grows the boot) is accepted with `npm run perf:check -- --update`,
which takes the middle of three runs and keeps the tolerances; say why in the
commit. It builds nothing, so run `npm run build` first. It is not in CI.

A metric gets a `tolerance` only where one is unavoidable, and it should
stay tiny. `typingStyleRecalcs` has 1: over 20-odd runs it read 40 or 41,
one recalc landing inside or just after the window depending on frame
timing. `bootFunctions` has 1 for the same reason: one scheduler function
runs or not. `bootCommits` has 1 since Monaco 0.58: main's replies land in
one React batch or two. Everything else matched exactly across runs, including with
the CPU throttled.

To add a count, put it in `measureCounts()`, then run
`npm run perf counts 10`, which prints every run and names any count that
varied. Keep it only if it holds still. Tried and left out: style recalcs,
layouts, mutations and functions run while opening the file (Shiki's colors
land in a different frame from run to run, so the count swings about 10
percent); functions run and call totals while typing, and call totals at
boot (Monaco's timers; they move with CPU speed); DOM node and listener
counts (they include garbage not yet collected).

For main-process behavior that Playwright cannot see (descriptor limits,
stdout closed), run the built app directly:
`(ulimit -n 256; npx electron out/main/index.js <dir> 2>&1 | head -c 1 >/dev/null) &`
then check with `pgrep` that it is still alive. That is how the Dock crash
was reproduced.
