import { useEffect, useRef, useState } from 'react'
import type { GitChange, GitCommit } from '@shared/types'
import {
  ArrowUp,
  Download,
  GitBranch,
  GitMerge,
  Loader,
  RefreshCw,
  RotateCcw,
  Upload
} from 'react-feather'
import { GIT_LETTER, GIT_TITLE, syncActionFor, type GitDecorations } from '../lib/git'
import { basename } from '../lib/paths'
import { badgeFor } from '../lib/fileBadges'
import { hasPrimaryModifier } from '../lib/keys'
import { RelativeTime } from './RelativeTime'

export type ChangesTab = 'changes' | 'history'

export interface CommitDraft {
  summary: string
  description: string
}

export interface LastCommit {
  sha: string
  summary: string
  at: number
}

interface Props {
  git: GitDecorations
  tab: ChangesTab
  onTabChange: (tab: ChangesTab) => void
  /** Root-relative paths whose checkbox is off. Everything else is included. */
  excluded: ReadonlySet<string>
  onToggle: (path: string) => void
  onToggleAll: (include: boolean) => void
  draft: CommitDraft
  onDraftChange: (draft: CommitDraft) => void
  onCommit: () => void
  /** Label of the git command running now, e.g. "Pushing…", or null. */
  busy: string | null
  lastCommit: LastCommit | null
  onUndo: () => void
  onSync: () => void
  /** The diff tab that is active, as a root-relative path, so its row highlights. */
  selected: string | null
  onOpenDiff: (path: string) => void
  onChangeContextMenu: (change: GitChange) => void
  onSwitchBranch: () => void
  onOpenCommit: (commit: GitCommit) => void
  onCommitContextMenu: (commit: GitCommit) => void
  /** Increments when a command asks for the summary field to take focus. */
  focusTick: number
}

const IDEAL_SUMMARY = 50
const PAGE = 100
/** Load the next page when fewer than this many rows remain below the viewport. */
const NEAR_BOTTOM_PX = 220

interface History {
  key: string
  commits: GitCommit[]
  unpushed: Set<string>
  hasMore: boolean
  loading: boolean
  error: string | null
}

const EMPTY_HISTORY: History = {
  key: '',
  commits: [],
  unpushed: new Set(),
  hasMore: false,
  loading: false,
  error: null
}

function ipcErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
}

// The sidebar's third view: branch and sync at the top, then Changes (a
// checkbox list and the commit box) or History (the branch's commits). The
// index is hidden on purpose: checked files get committed, the rest stay as
// changes, the way GitHub Desktop works. Git itself runs in main; this
// component only asks and renders.
export function ChangesView({
  git,
  tab,
  onTabChange,
  excluded,
  onToggle,
  onToggleAll,
  draft,
  onDraftChange,
  onCommit,
  busy,
  lastCommit,
  onUndo,
  onSync,
  selected,
  onOpenDiff,
  onChangeContextMenu,
  onSwitchBranch,
  onOpenCommit,
  onCommitContextMenu,
  focusTick
}: Props): React.JSX.Element {
  const summaryRef = useRef<HTMLInputElement>(null)
  const allRef = useRef<HTMLInputElement>(null)
  const [history, setHistory] = useState<History>(EMPTY_HISTORY)
  const historyRequest = useRef(0)

  const changes = git.changes
  const included = changes.filter((change) => !excluded.has(change.path))
  const allIncluded = included.length === changes.length
  const noneIncluded = included.length === 0

  useEffect(() => {
    if (focusTick > 0) summaryRef.current?.focus()
  }, [focusTick])

  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = !allIncluded && !noneIncluded
  }, [allIncluded, noneIncluded])

  // History follows HEAD: a new commit, a checkout, or a pull reloads the
  // first page. Loading starts inside a timer so no state is set
  // synchronously in the effect.
  const historyKey = `${git.head ?? ''}:${git.upstream ?? ''}:${git.ahead}`
  useEffect(() => {
    if (tab !== 'history' || !git.repo || history.key === historyKey) return
    const request = ++historyRequest.current
    const timer = window.setTimeout(() => {
      setHistory((current) => ({ ...current, loading: true, error: null }))
      window.api.gitLog(0, PAGE).then(
        (page) => {
          if (request !== historyRequest.current) return
          setHistory({
            key: historyKey,
            commits: page.commits,
            unpushed: new Set(page.unpushed),
            hasMore: page.hasMore,
            loading: false,
            error: null
          })
        },
        (error) => {
          if (request !== historyRequest.current) return
          setHistory({ ...EMPTY_HISTORY, key: historyKey, error: ipcErrorMessage(error) })
        }
      )
    }, 0)
    return () => window.clearTimeout(timer)
  }, [tab, git.repo, historyKey, history.key])

  function loadMoreHistory(): void {
    if (history.loading || !history.hasMore) return
    const request = ++historyRequest.current
    setHistory((current) => ({ ...current, loading: true }))
    window.api.gitLog(history.commits.length, PAGE).then(
      (page) => {
        if (request !== historyRequest.current) return
        setHistory((current) => ({
          ...current,
          commits: [...current.commits, ...page.commits],
          hasMore: page.hasMore,
          loading: false
        }))
      },
      (error) => {
        if (request !== historyRequest.current) return
        setHistory((current) => ({ ...current, loading: false, error: ipcErrorMessage(error) }))
      }
    )
  }

  const action = syncActionFor(git)
  const remote = git.upstream ? git.upstream.split('/')[0] : 'origin'
  const syncLabel = busy
    ? busy
    : action === 'publish'
      ? 'Publish branch'
      : action === 'pull'
        ? `Pull ${remote}`
        : action === 'push'
          ? `Push ${remote}`
          : action === 'fetch'
            ? `Fetch ${remote}`
            : 'No remote'
  const syncTitle =
    action === 'publish'
      ? 'Push this branch to the remote for the first time'
      : action === 'pull'
        ? 'Bring down the commits the remote has'
        : action === 'push'
          ? 'Send your commits to the remote'
          : action === 'fetch'
            ? 'Check the remote for new commits'
            : 'Add a remote with git remote add to push and pull'
  const SyncIcon =
    action === 'pull' ? Download : action === 'push' || action === 'publish' ? Upload : RefreshCw

  const summaryLength = draft.summary.length
  const canCommit = !busy && draft.summary.trim().length > 0 && included.length > 0
  const commitTitle = busy
    ? busy
    : draft.summary.trim().length === 0
      ? 'A commit summary is required'
      : included.length === 0
        ? 'Select one or more files to commit'
        : 'Commit the checked files (⌘↩)'
  const commitLabel = git.merging
    ? 'Commit merge'
    : `Commit ${included.length} ${included.length === 1 ? 'file' : 'files'}${git.branch ? ` to ${git.branch}` : ''}`

  if (!git.repo) {
    return (
      <div className="changes-view">
        <div className="changes-empty">
          <p>This folder is not a git repository.</p>
          <p className="muted">Run git init in a terminal, then come back.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="changes-view">
      <div className="changes-header">
        <button
          type="button"
          className="branch-button"
          title={
            git.detached
              ? 'Detached HEAD. Switch to a branch (⇧⌘B)'
              : `On ${git.branch}. Switch branch (⇧⌘B)`
          }
          onClick={onSwitchBranch}
        >
          {git.merging ? (
            <GitMerge size={14} strokeWidth={2} aria-hidden="true" />
          ) : (
            <GitBranch size={14} strokeWidth={2} aria-hidden="true" />
          )}
          <span className="branch-name">{git.branch ?? 'no branch'}</span>
          {git.detached && <span className="muted">detached</span>}
        </button>
        <button
          type="button"
          className="sync-button"
          title={syncTitle}
          disabled={busy !== null || action === 'none'}
          onClick={onSync}
        >
          {busy ? (
            <Loader className="spin" size={14} strokeWidth={2} aria-hidden="true" />
          ) : (
            <SyncIcon size={14} strokeWidth={2} aria-hidden="true" />
          )}
          <span className="sync-text">
            <span className="sync-label">{syncLabel}</span>
            <span className="sync-sub">
              {git.lastFetchedAt ? (
                <RelativeTime at={git.lastFetchedAt} prefix="Last fetched " />
              ) : git.hasRemote ? (
                'Never fetched'
              ) : (
                'Local only'
              )}
            </span>
          </span>
          {(git.ahead > 0 || git.behind > 0) && (
            <span className="sync-counts">
              {git.ahead > 0 && <span>↑{git.ahead}</span>}
              {git.behind > 0 && <span>↓{git.behind}</span>}
            </span>
          )}
        </button>
      </div>

      <div className="changes-tabs" role="tablist" aria-label="Changes or History">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'changes'}
          onClick={() => onTabChange('changes')}
        >
          Changes
          {changes.length > 0 && <span className="count">{changes.length}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'history'}
          onClick={() => onTabChange('history')}
        >
          History
        </button>
      </div>

      {tab === 'changes' ? (
        <>
          {git.merging && (
            <div className="changes-banner">
              <GitMerge size={13} strokeWidth={2} aria-hidden="true" />
              Merge in progress. Resolve any conflicts, then commit.
            </div>
          )}
          {changes.length === 0 ? (
            <div className="changes-empty">
              <p>No local changes</p>
              <p className="muted">
                {git.unborn
                  ? 'Add files to make the first commit.'
                  : 'Edits you make show up here, ready to commit.'}
              </p>
            </div>
          ) : (
            <div className="changes-list" role="list">
              <label className="changes-all">
                <input
                  ref={allRef}
                  type="checkbox"
                  checked={allIncluded}
                  onChange={(event) => onToggleAll(event.target.checked)}
                />
                <span>
                  {changes.length} changed {changes.length === 1 ? 'file' : 'files'}
                </span>
              </label>
              {changes.map((change) => (
                <ChangeRow
                  key={change.path}
                  change={change}
                  included={!excluded.has(change.path)}
                  selected={selected === change.path}
                  onToggle={() => onToggle(change.path)}
                  onOpen={() => onOpenDiff(change.path)}
                  onContextMenu={() => onChangeContextMenu(change)}
                />
              ))}
            </div>
          )}
          <form
            className="commit-box"
            onSubmit={(event) => {
              event.preventDefault()
              if (canCommit) onCommit()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && hasPrimaryModifier(event.nativeEvent)) {
                event.preventDefault()
                if (canCommit) onCommit()
              }
            }}
          >
            <div className="commit-summary">
              <input
                ref={summaryRef}
                type="text"
                className="commit-summary-input"
                placeholder="Summary (required)"
                value={draft.summary}
                spellCheck
                autoComplete="off"
                aria-label="Commit summary"
                onChange={(event) => onDraftChange({ ...draft, summary: event.target.value })}
              />
              {summaryLength > IDEAL_SUMMARY && (
                <span
                  className="commit-summary-length"
                  title="Great commit summaries contain fewer than 50 characters. Place extra information in the description."
                >
                  {summaryLength}
                </span>
              )}
            </div>
            <textarea
              className="commit-description"
              placeholder="Description"
              value={draft.description}
              rows={3}
              spellCheck
              aria-label="Commit description"
              onChange={(event) => onDraftChange({ ...draft, description: event.target.value })}
            />
            <button
              type="submit"
              className="cta commit-button"
              disabled={!canCommit}
              title={commitTitle}
            >
              {busy === 'Committing…' ? (
                <Loader className="spin" size={13} strokeWidth={2} aria-hidden="true" />
              ) : null}
              {commitLabel}
            </button>
          </form>
          {lastCommit && lastCommit.sha === git.head && (
            <div className="undo-bar">
              <span className="undo-text">
                <span className="muted">
                  <RelativeTime at={lastCommit.at} prefix="Committed " />
                </span>
                <span className="undo-summary" title={lastCommit.summary}>
                  {lastCommit.summary}
                </span>
              </span>
              <button
                type="button"
                className="cta secondary"
                disabled={busy !== null}
                title={
                  busy
                    ? 'Undo is disabled while the repository is being updated'
                    : 'Undo the commit and keep its changes'
                }
                onClick={onUndo}
              >
                <RotateCcw size={12} strokeWidth={2} aria-hidden="true" />
                Undo
              </button>
            </div>
          )}
        </>
      ) : (
        <div
          className="history-list"
          role="list"
          onScroll={(event) => {
            const element = event.currentTarget
            if (element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_PX)
              loadMoreHistory()
          }}
        >
          {history.error && <div className="changes-empty muted">{history.error}</div>}
          {!history.error && history.commits.length === 0 && !history.loading && (
            <div className="changes-empty">
              <p>No commits yet</p>
            </div>
          )}
          {history.commits.map((commit) => (
            <CommitRow
              key={commit.sha}
              commit={commit}
              unpushed={history.unpushed.has(commit.sha)}
              isHead={commit.sha === git.head}
              onOpen={() => onOpenCommit(commit)}
              onContextMenu={() => onCommitContextMenu(commit)}
            />
          ))}
          {history.loading && (
            <div className="history-loading muted">
              <Loader className="spin" size={13} strokeWidth={2} aria-hidden="true" /> Loading…
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function ChangeRow({
  change,
  included,
  selected,
  onToggle,
  onOpen,
  onContextMenu
}: {
  change: GitChange
  included: boolean
  selected: boolean
  onToggle: () => void
  onOpen: () => void
  onContextMenu: () => void
}): React.JSX.Element {
  const name = basename(change.path)
  const dir = change.path.includes('/') ? change.path.slice(0, change.path.lastIndexOf('/')) : ''
  const badge = badgeFor(name)
  return (
    <div
      className={`change-row git-${change.status}${selected ? ' selected' : ''}`}
      role="listitem"
      data-path={change.path}
      title={change.oldPath ? `${change.oldPath} → ${change.path}` : change.path}
      onContextMenu={(event) => {
        event.preventDefault()
        onContextMenu()
      }}
    >
      <input
        type="checkbox"
        checked={included}
        aria-label={`Include ${name}`}
        onChange={onToggle}
        onClick={(event) => event.stopPropagation()}
      />
      <button type="button" className="change-open" onClick={onOpen}>
        {badge && (
          <span className="badge" style={{ color: badge.color }} aria-hidden="true">
            {badge.label}
          </span>
        )}
        <span className="change-name">{name}</span>
        {dir && <span className="change-dir">{dir}</span>}
        <span className="git-letter" title={GIT_TITLE[change.status]}>
          {GIT_LETTER[change.status]}
        </span>
      </button>
    </div>
  )
}

function CommitRow({
  commit,
  unpushed,
  isHead,
  onOpen,
  onContextMenu
}: {
  commit: GitCommit
  unpushed: boolean
  isHead: boolean
  onOpen: () => void
  onContextMenu: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={`commit-row${isHead ? ' head' : ''}`}
      role="listitem"
      data-sha={commit.sha}
      title={`${commit.shortSha} · ${commit.authorName}`}
      onClick={onOpen}
      onContextMenu={(event) => {
        event.preventDefault()
        onContextMenu()
      }}
    >
      <span className="commit-summary-text">{commit.summary || commit.shortSha}</span>
      <span className="commit-meta">
        <span className="commit-author">{commit.authorName}</span>
        <span className="commit-dot">·</span>
        <RelativeTime at={commit.authorDate} />
      </span>
      {unpushed && (
        <span className="commit-unpushed" title="This commit has not been pushed to the remote">
          <ArrowUp size={12} strokeWidth={2.5} aria-hidden="true" />
        </span>
      )}
    </button>
  )
}
