# Editor, highlighting, and themes

Everything in this file lives in `src/renderer/src/lib/monaco.ts` unless noted.

## Monaco

The editor is `monaco-editor` 0.58, imported in full. Each editor group owns
one `EditorPane.tsx`, which creates a Monaco instance for the life of that
group and swaps models into it; view state (scroll, cursor) is saved per
model so switching files feels stable. Models are shared, so the same file in
two groups edits in sync. `App.tsx` keeps the instances in `editorsRef` keyed
by group id and talks to the active group's editor for commands.

Monaco's language services run in web workers. Vite bundles them from the
`?worker` imports at the top of `lib/monaco.ts`, and `self.MonacoEnvironment`
picks one by label. The import specifiers go through monaco-editor's package
`exports` map, so they look like `monaco-editor/editor/editor.worker.js`, not
`monaco-editor/esm/vs/...`. The wrong form fails at build time with "Rollup
failed to resolve import".

Since 0.56 the TypeScript service defaults are exported at the top level:
`monaco.typescript.typescriptDefaults`, not `monaco.languages.typescript`.
Semantic validation is switched off there because there is no project to
resolve imports against; syntax errors still show. The same block turns off
Monaco's own document formatters (TypeScript, and the JSON, CSS, and HTML
services) because Prettier is the formatter; see "Formatting" in
`architecture.md`.

Markdown, MDX, and plain text turn `quickSuggestions` off (`EditorPane.tsx`,
set when the model is swapped in). Nothing serves those languages, so the
popup was only words already in the file, opening on every word of prose.
Ctrl+Space still asks for it. Code goes back to the default by passing
`undefined`, not `true`: `true` also turns the popup on inside comments and
strings, which the perf check caught as four times the typing mutations.

## Highlighting comes from Shiki, not Monaco

Monaco's built-in tokenizers (Monarch) are approximations. hypertext instead
loads real TextMate grammars through Shiki and feeds them to Monaco through
`lib/shikiMonaco.ts`, a small adapter derived from `@shikijs/monaco` (MIT)
that loads on demand:

- At import time, `lib/monaco.ts` registers a lazy tokens-provider factory
  (`monaco.languages.registerTokensProviderFactory`) for every Monaco
  language id that maps to a grammar in `SHIKI_LANGUAGES`. Registering before
  any model exists is what lets it replace Monaco's own Monarch factory.
- The first time a file of that language opens, the factory awaits the
  runtime, `highlighter.loadLanguage(id)` (4 to 36 ms per grammar), and
  returns the provider. Nothing loads at boot; loading all 34 grammars up
  front used to cost about 400 ms of main thread and 15 to 35 MB of heap.
- `createHighlighter` starts with the saved theme only and no grammars.
  `ShikiMonacoBridge.useTheme(id)` loads a theme when it is first selected,
  defines it in Monaco, and rebuilds the color-to-scope map the tokenizer
  uses. The picker lists themes from `bundledThemesInfo` metadata.

To support another language, add it to `SHIKI_LANGUAGES`. If Monaco does not
know the language id, also add an entry to `EXTRA_LANGUAGES` with file
extensions and a language configuration (brackets, comments).

`.tsx` and `.jsx` are deliberately registered as their own languages (`tsx`,
`jsx`) instead of Monaco's default mapping to `typescript`/`javascript`,
because Shiki's TypeScript grammar does not understand JSX.

Shiki uses its WASM Oniguruma engine, inlined as base64. That is why the CSP in
`src/renderer/index.html` includes `'wasm-unsafe-eval'`. The JavaScript regex
engine was measured and rejected: it saves the 24 ms WASM instantiation but
tokenizes TypeScript at half the speed and long lines six to eight times
slower.

## Themes

Theme ids are Shiki's bundled theme ids (`github-dark`, `catppuccin-mocha`,
...). `StatusBar.tsx` lists them from `runtime.themes`, grouped by
light/dark. The chosen id is stored in localStorage as `hypertext.theme`.

Changing the theme does two things (see the theme effect in `App.tsx`):

1. `runtime.bridge.useTheme(id)`, which loads the theme if needed and calls
   `monaco.editor.setTheme(id)`.
2. `applyChromeTheme(theme)` in `lib/chrome.ts`, which reads the VS Code
   workbench colors from the theme (`sideBar.background`,
   `list.activeSelectionBackground`, `statusBar.background`, ...) and writes
   CSS custom properties on `:root`. Themes may omit any key, so every
   property has a fallback chain that ends in a color derived from the editor
   background and foreground. Add new chrome colors there, not in CSS.
   The window background behind the panels (`--bg-app`) is the darkest of
   the theme's activity bar, title bar, sidebar, and editor colors, pushed a
   little darker still so both panels read as raised. Tab colors come from
   the `tab.*` and `editorGroupHeader.tabsBackground` keys.

The defaults in `assets/app.css` only cover the moment before Monaco loads.

## Diffs

Diff tabs and commit pages are drawn by `@pierre/diffs`, not Monaco. It
runs its own Shiki highlighter (the JavaScript regex engine, loading
grammars by file name on demand) inside a shadow root, so it and the editor
each hold a copy of the grammars they have used. It takes the same Shiki
theme id the editor uses (`theme: themeId` in `DiffView.tsx` and
`CommitView.tsx`), so a theme change recolors both; the header font,
code font, size, and tab size come from CSS variables on the host
(`--diffs-font-family` and friends, set from the editor settings). Its
edit mode and worker pool are separate entry points that the app does not
import.

## Large files

Main refuses files over 20 MB. Above 5 MB (Monaco's own cutoff for bracket
pair colorization) `EditorPane.tsx` turns off occurrence highlighting,
folding, minimap characters, and word-based suggestions, because each of
those scans the whole document on the main thread. Monaco itself stops
tokenizing above 300k lines (`largeFileOptimizations`).

## Build output

Shiki's full bundle references every grammar through dynamic imports, so a
production build emits about 400 small chunks under `out/renderer/assets`.
Only the grammars in `SHIKI_LANGUAGES` are ever fetched. This is expected.

## Live preview

Markdown tabs in live preview are CodeMirror 6, not Monaco, because Monaco
cannot hide or replace text: decorations can dim a `**` but never take it
out of the line. Obsidian works the same way (a CodeMirror 6 editor whose
Live Preview is one extension over source mode). The code is in
`lib/livePreview/` and `components/LivePreview.tsx`, loaded lazily, so a
window that never shows live preview never fetches CodeMirror.

- **The Monaco model stays the source of truth.** `sync.ts` sends every
  CodeMirror edit into the model with `pushEditOperations` and every model
  change made elsewhere (another group, a disk reload, Replace All) back
  into CodeMirror, converting by line and column so CRLF files line up.
  Dirty tracking, save, hot exit, and format all keep working on the model.
  CodeMirror's own history is not loaded: ⌘Z and Edit > Undo call
  `model.undo()`, and a pause or a different kind of edit starts a new undo
  step, so undo is shared with any Monaco tab showing the file.
- **The language** is `@lezer/markdown` with its GFM extensions wrapped in
  a bare `Language`. `@codemirror/lang-markdown` is left out because it
  pulls in the HTML language and autocomplete.
- **Hiding markup** (`decorations.ts`) walks the syntax tree over the
  visible ranges and replaces marks with nothing or with a widget unless the
  selection touches them: header marks, emphasis and code marks, a link's
  brackets and URL, quote marks. Bullets, task boxes, rules, and images are
  widgets. It rebuilds on edits, scrolling, selection, and focus. Tables
  stay as monospace text; a grid that edits is a project of its own.
- **MDX** gets the same parser plus `mdx.ts`, a small `@lezer/markdown`
  extension: at the top level a block starting with `import`, `export`, a
  JSX tag, or `{` runs to the next blank line (as MDX reads it), and `{...}`
  inside a paragraph is an expression. Those nodes, and inline JSX tags
  (which parse as `HTMLTag`), show as code colored by the tsx grammar. They
  are never rendered or run. The inline code box has no padding because
  CodeMirror cuts a mark into a piece per colored token, and padded pieces
  open gaps in the middle of the code.
- **Fenced code** is colored by the editor's Shiki highlighter
  (`codeHighlight.ts`, `codeToTokens` with the current theme), cached per
  block. Fences inside a list or quote stay plain because their line
  prefixes would shift the offsets.
- **Look**: the theme is CSS variables from `lib/chrome.ts`, so it follows
  the Shiki theme like the rest of the chrome. Prose uses the window's font
  at the reading preview's measure (760px); code uses the editor font.
- `App.tsx` keeps the live editors in `liveEditorsRef` by group, and Go to
  Line, search results, the command bar's close, and focus moves between
  groups go to the live editor when a group shows one. Monaco's own actions
  in the `>` palette still target the hidden Monaco instance.
