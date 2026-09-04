# Borrowed from GitHub Desktop

GitHub Desktop (https://github.com/desktop/desktop, MIT) is the app the git
integration replaces, so in September 2026 we read its source for the rules
it learned the hard way. This file records what came over into
`src/main/git.ts` and the Changes view, what was left behind and why, and
where to look for more. Its code was never a dependency; the ideas and a few
regexes were adapted, with attribution in `THIRD_PARTY_NOTICES.md`.

## Getting a copy

```bash
git clone --depth 1 --filter=blob:none https://github.com/desktop/desktop
```

Everything relevant is under `app/src`: `lib/git/*.ts` (one file per git
command), `lib/status-parser.ts`, `lib/patch-formatter.ts`,
`lib/stores/git-store.ts` and `app-store.ts` (the flows), `ui/changes/*`,
`ui/history/*`, `ui/toolbar/push-pull-button.tsx`, and
`lib/git/core.ts` plus dugite's error list for the stderr regexes.

## Taken (September 2026)

| Idea                                                                                                              | Theirs                                                                                              | Ours                                                                                         |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| The index is hidden: unstage all, stage the checked files, commit                                                 | `lib/git/commit.ts` `createCommit`, `lib/git/update-index.ts` `stageFiles`, `reset.ts` `unstageAll` | `commit()` in `src/main/git.ts` (`reset -- .`, `add -A --pathspec-from-file`, `commit -F -`) |
| Exit codes that are not errors, per call                                                                          | `lib/git/core.ts` `successExitCodes`                                                                | `okCodes` in `run()`                                                                         |
| Classify stderr into one sentence                                                                                 | dugite `lib/errors.ts` `GitErrorRegexes`, `core.ts` `getDescriptionForError`                        | `FAILURES` table and `describeFailure()`                                                     |
| `TERM=dumb`, `GIT_TERMINAL_PROMPT=0`, no prompts                                                                  | `lib/git/authentication.ts` `envForAuthentication`                                                  | `gitEnv()`                                                                                   |
| Split NUL-separated output as bytes before decoding                                                               | `lib/split-buffer.ts`                                                                               | `splitNul()`                                                                                 |
| Porcelain v2 rules: renames carry the old path, `AD` rows are hidden, conflicts first                             | `lib/status-parser.ts`, `models/status.ts`                                                          | `status()` and `changeStatus()`                                                              |
| Untracked directories expanded to files for the list                                                              | `--untracked-files=all`                                                                             | one `ls-files --others` over the untracked directories, so the tree keeps its folder rows    |
| Log through `-z` with `%x00` fields, `--date=raw`, trailers                                                       | `lib/git/log.ts` `getCommits`, `git-delimiter-parser.ts`, `interpret-trailers.ts`                   | `LOG_FIELDS`, `parseLog()`, `parseCoAuthors()`, `stripTrailers()`                            |
| Files in a commit with counts from one `--raw --numstat -z` call                                                  | `lib/git/log.ts` `getChangedFiles`, `parseRawLogWithNumstat`                                        | `parseRawNumstat()`                                                                          |
| Unpushed commits are `@{upstream}..HEAD`                                                                          | `lib/git/rev-list.ts`                                                                               | `unpushedCommits()`                                                                          |
| Discard: restore tracked files, Trash the rest                                                                    | `lib/stores/git-store.ts` `discardChanges`, `checkout-index.ts`                                     | `discard()` plus `shell.trashItem` in `src/main/index.ts`                                    |
| Undo commit is a mixed reset to the parent, message restored                                                      | `git-store.ts` `undoCommit`, `ui/changes/undo-commit.tsx`                                           | `undoCommit()`, the Undo bar in `ChangesView.tsx`                                            |
| Push sets the upstream the first time; pull adds `--ff` only when `pull.ff` is unset, with `rebase.backend=merge` | `lib/git/push.ts`, `pull.ts`                                                                        | `push()`, `pull()`                                                                           |
| Remote URL parsing for Open on GitHub                                                                             | `lib/remote-parsing.ts`                                                                             | `REMOTE_PATTERNS`, `parseRemoteUrl()`                                                        |
| One sync button whose label follows the branch state                                                              | `ui/toolbar/push-pull-button.tsx`                                                                   | `syncActionFor()` in `lib/git.ts`, the button in `ChangesView.tsx`                           |
| "Last fetched 17 h ago" that updates itself                                                                       | `ui/relative-time.tsx`                                                                              | `lib/relativeTime.ts`, `RelativeTime.tsx`                                                    |
| Commit box rules: summary required, a file checked, ⌘↩, the 50-character nudge                                    | `ui/changes/commit-message.tsx`                                                                     | `ChangesView.tsx`                                                                            |
| History in pages of 100, more when near the bottom                                                                | `git-store.ts` `CommitBatchSize`, `ui/history/compare.tsx`                                          | `PAGE` and `loadMoreHistory()` in `ChangesView.tsx`                                          |
| Type a branch name that does not exist to create it                                                               | `ui/branches/branches-list.tsx`                                                                     | the `@` picker in `CommandBar.tsx`                                                           |
| Confirm before discarding, undoing with a dirty tree, resetting                                                   | `ui/discard-changes/*`, `ui/undo/*`, `ui/reset/*`                                                   | the dialogs in `registerGitIpc()`                                                            |
| Size gates: refuse a huge diff before it reaches the renderer                                                     | `lib/git/diff.ts` `MaxDiffBufferSize`, `MaxReasonableDiffSize`                                      | `MAX_DIFF_SIDE`, `MAX_PATCH`                                                                 |
| Background fetch and a fetch on focus                                                                             | `lib/stores/helpers/background-fetcher.ts`                                                          | `fetchInBackground()` in `src/main/workspace.ts` (10 min, 5 min on focus)                    |

Things we deliberately did differently:

- They compare a renamed file's working copy against the index. We compare
  every file against HEAD, which is what the hidden index means.
- Their diffs come from `git diff` patches parsed by their own parser. Ours
  come as two blobs (`git show HEAD:path` and the disk, or the live buffer)
  rendered by `@pierre/diffs`, which is what lets unchanged context expand
  and lets the diff follow unsaved edits.
- Their credential helper is their own binary answering with a stored
  token. We use whatever git already has; `gitEnv()` only adds Homebrew's
  bin to the path so `gh auth git-credential` works from a Dock launch.
- Their status runs on focus and after operations only. Ours also follows
  the filesystem watcher, so a commit made in a terminal shows up without a
  click.

## Left behind, and why

- **Line-level partial commits** (`lib/patch-formatter.ts`,
  `models/diff/diff-selection.ts`). About 330 lines that rebuild each hunk
  from the selected lines and pipe it to `git apply --cached --unidiff-zero`.
  Its inputs map one to one onto Pierre's `Hunk` model (`hunkContent`,
  `additionStart`, `deletionStart`, `noEOFCR*`), so the port is about 120
  pure renderer lines plus the rename dance in `lib/git/apply.ts`
  (`ls-tree` then `update-index --cacheinfo`). Round two, if whole-file
  commits turn out not to be enough.
- **Progress bars for push, pull, and fetch** (`lib/progress/*`). Their own
  comment calls the step weights "highly approximate (some would say
  outright inaccurate)". A spinner on the sync button is enough.
- **Stash** (`lib/git/stash.ts`). The file opens with "Here be dragons".
  Switching branches with a dirty tree fails with a clear message instead.
- **Their diff parser, context expansion, and CodeMirror highlighting.**
  `@pierre/diffs` and Shiki cover all of it.
- **Compare to branch, amend, revert, cherry-pick, reorder, squash, rebase,
  tags, the filter box over changes, Copilot messages, LFS, submodules,
  the credential trampoline.** Not what a small editor needs.
- **Their focus and timer refresh machinery.** The watcher already does
  better.

## Git quirks honored

From their comments, now enforced in `src/main/git.ts`:

1. Exit codes that are not errors: `status` 128 outside a repo, `log` 128 on
   an unborn branch, `config --get` 1 when unset, `show` 128 when the path is
   not in the revision, `remote get-url` 2, `rev-list` 128 when there is no
   upstream, `check-ref-format` 1 for a bad name.
2. Long path lists go through stdin with NUL separators
   (`--pathspec-from-file=- --pathspec-file-nul`) and `--literal-pathspecs`,
   never argv and never globs.
3. `-C` before `-M` in `git log`, and `-m --first-parent` so a merge commit
   diffs against its first parent.
4. Ref decorations split on comma-space, because tag names may contain
   commas.
5. `%(trailers:key=Co-authored-by,valueonly,unfold)` gives co-authors
   without parsing the body; the body then has those lines stripped.
6. `-c rebase.backend=merge` on pull, and `--ff` only when the user has no
   `pull.ff`.
7. Paths are bytes: split on NUL first, decode each piece after.
8. `--no-optional-locks` on status, so a refresh never blocks a terminal.
