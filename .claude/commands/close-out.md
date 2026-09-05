---
description: Close out an approved change: smoke test, docs, commit, install:mac
argument-hint: "[what changed]"
---

Close out a change the user has already reviewed in the dev window and approved
("looks good"). If it has not been shown and approved in this conversation,
stop and say so instead of running these steps. This command does not push.

$ARGUMENTS names the change when given; otherwise take it from the
conversation and `git status` / `git diff`.

## Steps

1. Stop any `npm run dev` process this session started: it rebuilds `out/`
   on change and would fight the production build. Leave the installed app
   in /Applications alone; it is not in the way of anything here.
2. `npm run build && npm run smoke`. Report a failure with its output and fix
   the cause, then rerun; never skip or narrow the run. When it passes, look
   at the screenshots in `out/smoke/` for anything the assertions would not
   catch (layout, colors, a wrong icon).
3. Update the docs for the area: the `agent_docs/` file CLAUDE.md lists for
   it, CLAUDE.md's overview if the feature list changed, README if user-facing
   behavior changed, and FEATURES.md: a row in the right section for each
   feature that landed, naming its smoke step, or `none` when no step drives
   it. Match the existing prose: short, plain, and about why things are the
   way they are.
4. If step 2 changed code, run `npm run typecheck && npm run lint` again.
5. Delete any stray `out/` subdirectory a probe wrote; it would ship inside
   the asar. `out/smoke` and top-level `out/*.png` are already excluded.
6. Commit the change and its docs together. Check `git status` for unrelated
   files first and stage paths, not `git add -A`. Subject in the repo's
   style: one line under about 70 characters, imperative or descriptive, a
   colon for the detail when it helps ("New app icon: a text cursor on a
   pale blue tile with depth"). Add body paragraphs only when the subject
   cannot carry the why.
7. `npm run install:mac`. It replaces the bundle in /Applications (or
   ~/Documents when that is blocked; the script says which). Check first
   with `pgrep -f "hypertext.app/Contents/MacOS/hypertext$"`: if the
   installed app is running, the install still works but that copy keeps
   running the old build until relaunched. Say so and let the user relaunch
   it; do not quit it.

## Report

Smoke result, which docs changed, the commit hash and subject, where the app
was installed, and whether the running copy still needs a relaunch.
