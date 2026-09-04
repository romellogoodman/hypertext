# Third-party notices

hypertext bundles its dependencies unmodified under their own licenses (see
`node_modules/*/LICENSE` in a checkout). The code below was copied or adapted
into this repository rather than depended on.

## @pierre/trees

Copyright The Pierre Computer Company. Licensed under the Apache License,
Version 2.0. Source: https://github.com/pierrecomputer/pierre
(`packages/trees`).

Adapted, with modifications, into:

- `src/renderer/src/lib/treeNames.ts` from
  `packages/trees/src/components/OverflowText.tsx` (`splitExtension`).
- `src/renderer/src/lib/treeDrag.ts` from
  `packages/trees/src/model/dragAndDrop.ts` (`isSelfOrDescendantDrop`) and
  `packages/trees/src/render/FileTreeView.tsx` (`getDragEdgeScrollDelta`).

The trees NOTICE file states that its drag-and-drop implementation derives
from `@headless-tree/core` by Lukas Bach, MIT licensed. That notice is
reproduced here as required:

> MIT License
>
> Copyright (c) Lukas Bach
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

The Apache License 2.0 text is at https://www.apache.org/licenses/LICENSE-2.0.

`@pierre/diffs`, from the same repository and under the same license, is
bundled unmodified into the renderer for the diff and commit views.

## GitHub Desktop

Copyright (c) GitHub, Inc. Licensed under the MIT License. Source:
https://github.com/desktop/desktop (`app/src`).

Adapted, with modifications, into `src/main/git.ts`:

- the table of stderr patterns that turn a failed git command into one
  sentence, from `app/src/lib/git/core.ts` and dugite's `lib/errors.ts`;
- the porcelain v2 status rules (renames carry the old path, added-then-
  deleted rows are hidden) from `app/src/lib/status-parser.ts`;
- the unstage-all, stage-the-checked-paths, commit sequence from
  `app/src/lib/git/commit.ts` and `update-index.ts`;
- the remote URL patterns from `app/src/lib/remote-parsing.ts`;
- the relative time steps from `app/src/ui/relative-time.tsx`, into
  `src/renderer/src/lib/relativeTime.ts`.

> MIT License
>
> Copyright (c) GitHub, Inc.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.
