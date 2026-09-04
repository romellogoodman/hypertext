# Borrowed from @pierre/trees

`@pierre/trees` (https://trees.software, source in
https://github.com/pierrecomputer/pierre under `packages/trees`, Apache 2.0)
is a file tree library from The Pierre Computer Company. In September 2026
we went through it for ideas. This file records what came over, what was left
behind and why, and where to look if you want more. We copy ideas and small
functions into our own tree; the package itself is never a dependency.

## Getting a copy

```bash
git clone --depth 1 https://github.com/pierrecomputer/pierre.git
```

The repo uses Git LFS for two fixture files. Without `git-lfs` installed the
checkout stops halfway with `git-lfs: command not found`; finish it with the
filter switched off (only the LFS fixtures stay as pointer files):

```bash
git -c filter.lfs.smudge= -c filter.lfs.clean= -c filter.lfs.process= \
    -c filter.lfs.required=false restore --source=HEAD :/
```

The docs are also available as one text file:
https://trees.software/llms-full.txt. The package is about 14,500 lines:
`src/model/FileTreeController.ts` (state), `src/render/FileTreeView.tsx`
(Preact renderer), `src/model/*` (pure helpers, each with a test in `test/`),
`src/style.css`.

## Taken (September 2026)

| Idea                                                  | Theirs                                                                                      | Ours                                                                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Truncate before the extension (`long-na….tsx`)        | `components/OverflowText.tsx` `splitExtension`; two-sided clip in `style.css`               | `lib/treeNames.ts` (adapted), one-sided CSS `.stem`/`.ext` in `app.css`                                     |
| Keyboard navigation, one Tab stop, ARIA levels        | `render/FileTreeView.tsx` key switch, `render/rowAttributes.ts`                             | `lib/treeKeys.ts`, body `tabIndex=0` in `Sidebar.tsx`, rows `tabIndex=-1`                                   |
| Reveal the active file                                | `FileTreeController.scrollToPath`, `render/scrollTarget.ts`                                 | `revealPath`/`revealFocus` in `workspaceContext.ts`, effects in `FileTree.tsx`, `reveal-in-sidebar` command |
| Drag a row onto a folder to move it                   | `model/dragAndDrop.ts`, hover-open and edge scroll in `render/FileTreeView.tsx`             | `lib/treeDrag.ts` (`isSelfOrDescendantDrop`, `edgeScrollDelta` adapted)                                     |
| Dotfiles first within folders and within files        | `utils/sortChildren.ts`                                                                     | `compareEntries` in `src/main/fs.ts`                                                                        |
| Indent guides shown on hover                          | `style.css` "LIST INDENTATION"                                                              | `.node::before` gradient in `app.css`, `--depth` set per row                                                |
| Dot on folders that contain changes                   | `render/FileTreeView.tsx` `getBuiltInGitStatusDecoration`, `utils/gitStatusPresentation.ts` | `dirStatus` returns `contains:<status>` in `lib/git.ts`, `.git-dot`                                         |
| Selection and hover color fallbacks                   | `utils/themeToTreeStyles.ts`                                                                | `applyChromeTheme` in `lib/chrome.ts`                                                                       |
| Fold single-child folder chains (`src / main / java`) | `packages/path-store/src/flatten.ts`, segments in `render/FileTreeView.tsx`                 | `readChain` in `FileTree.tsx`; each segment is its own drop target                                          |

Copied functions carry a comment naming the source file, and
`THIRD_PARTY_NOTICES.md` has the attribution. Reimplemented ideas need none.

Things we deliberately did differently:

- Their middle truncation clips both ends of the name and hides its marker
  with a container query; ours clips the stem only, which is enough to keep
  the extension in view.
- Their focused row's parent guide draws stronger. Ours draws all guides the
  same; doing better needs a per-row stylesheet rule, which was not worth it.
- Their drop targets support multi-selection drags. We have no selection
  model separate from the active file, so one row moves at a time.

## Left behind, and why

- **Virtualization and sticky folder headers** (`model/virtualization.ts`,
  `model/layout.ts`). Requires flattening the tree into fixed-height rows,
  which is a rewrite of `FileTree.tsx`. Our tree renders lazily per folder
  and nothing has been slow. `computeWindowRange` in `virtualization.ts` is
  pure and copyable if a huge open folder ever forces the issue.
- **Type-to-filter inside the tree** (`FileTreeController` `#setSearchState`,
  `model/searchHelpers.ts`). Overlaps with `Cmd+P`, and a small editor does
  not want two file finders. Would build on the file index App already holds.
- **Multi-select and range select** (`render/rowClickPlan.ts`,
  `FileTreeController` anchor-based ranges). Only worth it with multi-delete
  or multi-drag.
- **F2 to rename** is a fifteen-line follow-up now that rows take focus:
  a `rename` command that calls `setTreeEdit({ kind: 'rename', path })` for
  the focused row's `data-path`.
- **The controller-plus-renderer architecture.** Path-first identity is a
  good discipline, and we now use `data-path` attributes the same way, but
  their 2,200-line controller and 3,900-line view exist to serve
  virtualization, shadow DOM, SSR hydration, and touch drags. None of those
  apply here.
- **Built-in icon set** (`builtInIcons.ts`). Hypertext uses text badges by
  choice.

## Sibling packages worth knowing about

The monorepo also holds `packages/diffs` (`@pierre/diffs`, the diff
renderer behind the Changes view's diff tabs and commit pages; unlike trees
it is a real dependency, see `editor_and_themes.md`) and `packages/theming`
(VS Code theme keys to CSS variables, with a luminance helper). What the
git integration took from GitHub Desktop is in
`borrowed-github-desktop.md`.
