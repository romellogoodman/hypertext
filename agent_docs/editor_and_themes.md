# Editor, highlighting, and themes

Everything in this file lives in `src/renderer/src/lib/monaco.ts` unless noted.

## Monaco

The editor is `monaco-editor` 0.56, imported in full. Each editor group owns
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

In 0.56 the TypeScript service defaults are exported at the top level:
`monaco.typescript.typescriptDefaults`, not `monaco.languages.typescript`.
Semantic validation is switched off there because there is no project to
resolve imports against; syntax errors still show.

## Highlighting comes from Shiki, not Monaco

Monaco's built-in tokenizers (Monarch) are approximations. hypertext instead
loads real TextMate grammars through Shiki and hands them to Monaco with
`shikiToMonaco` from `@shikijs/monaco`. That call:

- defines a Monaco theme for every theme Shiki has loaded,
- replaces `monaco.editor.setTheme` with a version that also switches Shiki,
- registers a tokens provider for every language that is loaded in Shiki
  **and** registered in Monaco (matched by id, aliases count).

Both lists are fixed at startup. `SHIKI_LANGUAGES` decides which grammars
load; every bundled theme loads. Anything loaded later would not be wired to
Monaco, and calling `shikiToMonaco` twice re-wraps `setTheme`, so do not lazy
load. To support another language, add it to `SHIKI_LANGUAGES`. If Monaco does
not know the language id, also add an entry to `EXTRA_LANGUAGES` with file
extensions and a language configuration (brackets, comments).

`.tsx` and `.jsx` are deliberately registered as their own languages (`tsx`,
`jsx`) instead of Monaco's default mapping to `typescript`/`javascript`,
because Shiki's TypeScript grammar does not understand JSX.

Shiki uses its WASM Oniguruma engine, inlined as base64. That is why the CSP in
`src/renderer/index.html` includes `'wasm-unsafe-eval'`.

## Themes

Theme ids are Shiki's bundled theme ids (`github-dark`, `catppuccin-mocha`,
...). `StatusBar.tsx` lists them from `runtime.themes`, grouped by
light/dark. The chosen id is stored in localStorage as `hypertext.theme`.

Changing the theme does two things (see the theme effect in `App.tsx`):

1. `monaco.editor.setTheme(id)` for the editor.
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

## Build output

Shiki's full bundle references every grammar through dynamic imports, so a
production build emits about 400 small chunks under `out/renderer/assets`.
Only the grammars in `SHIKI_LANGUAGES` are ever fetched. This is expected.
