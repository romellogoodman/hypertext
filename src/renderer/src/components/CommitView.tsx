import { useEffect, useMemo, useRef, useState } from 'react'
import { parsePatchFiles, type FileDiffContentsLoader } from '@pierre/diffs'
import {
  CodeView,
  type CodeViewHandle,
  type CodeViewItem,
  type CodeViewReactOptions
} from '@pierre/diffs/react'
import type { GitCommitDetail, GitCommitFile } from '@shared/types'
import type { Settings } from '@shared/settings'
import { Copy, Loader } from 'react-feather'
import { GIT_LETTER, GIT_TITLE } from '../lib/git'
import { absoluteTime } from '../lib/relativeTime'
import { RelativeTime } from './RelativeTime'

interface Props {
  sha: string
  settings: Settings
  themeId: string
  onOpenFile: (relativePath: string) => void
}

function ipcErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
}

// A commit tab: the message, who made it, its files, and every file's diff
// on one scrolling page (a CodeView from @pierre/diffs, which virtualizes).
// The patch comes from one git call and covers all files; unchanged context
// is loaded per file only when a hunk is expanded.
export function CommitView({ sha, settings, themeId, onOpenFile }: Props): React.JSX.Element {
  const [detail, setDetail] = useState<GitCommitDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const viewerRef = useRef<CodeViewHandle<undefined, undefined>>(null)

  useEffect(() => {
    let cancelled = false
    window.api.gitCommitDetail(sha).then(
      (result) => {
        if (!cancelled) setDetail(result)
      },
      (failure) => {
        if (!cancelled) setError(ipcErrorMessage(failure))
      }
    )
    return () => {
      cancelled = true
    }
  }, [sha])

  // One CodeView item per file with hunks. Binary files and pure renames
  // have no hunks and show only in the list above.
  const items = useMemo<CodeViewItem<undefined>[]>(() => {
    if (!detail?.patch) return []
    const parsed = parsePatchFiles(detail.patch, { cacheKeyPrefix: `commit-${sha}` })
    const result: CodeViewItem<undefined>[] = []
    for (const patch of parsed) {
      for (const fileDiff of patch.files) {
        if (fileDiff.hunks.length === 0) continue
        result.push({ id: fileDiff.name, type: 'diff', fileDiff })
      }
    }
    return result
  }, [detail, sha])

  const loadDiffFiles = useMemo<FileDiffContentsLoader>(
    () => async (fileDiff) => {
      const diff = await window.api.gitCommitFile(sha, fileDiff.name, fileDiff.prevName)
      const newFile = { name: fileDiff.name, contents: diff.new ?? '' }
      if (diff.old === null) return { oldFile: null, newFile }
      return { oldFile: { name: fileDiff.prevName ?? fileDiff.name, contents: diff.old }, newFile }
    },
    [sha]
  )

  const options = useMemo<CodeViewReactOptions<undefined, undefined>>(
    () => ({
      theme: themeId,
      diffStyle: settings.diffStyle,
      overflow: settings.wordWrap ? 'wrap' : 'scroll',
      hunkSeparators: 'line-info',
      lineDiffType: 'word-alt',
      tokenizeMaxLineLength: 1000,
      stickyHeaders: true,
      layout: { paddingTop: 0, paddingBottom: 48, gap: 12 },
      loadDiffFiles
    }),
    [themeId, settings.diffStyle, settings.wordWrap, loadDiffFiles]
  )
  const style = useMemo(
    () =>
      ({
        '--diffs-font-family': settings.fontFamily,
        '--diffs-font-size': `${settings.fontSize}px`,
        '--diffs-tab-size': String(settings.tabSize)
      }) as React.CSSProperties,
    [settings.fontFamily, settings.fontSize, settings.tabSize]
  )

  if (error)
    return (
      <div className="viewer commit-view">
        <div className="diff-message">{error}</div>
      </div>
    )
  if (!detail)
    return (
      <div className="viewer commit-view">
        <div className="diff-message muted">
          <Loader className="spin" size={14} strokeWidth={2} aria-hidden="true" /> Loading…
        </div>
      </div>
    )

  const { commit, files } = detail
  const additions = files.reduce((sum, file) => sum + (file.additions ?? 0), 0)
  const deletions = files.reduce((sum, file) => sum + (file.deletions ?? 0), 0)
  const itemIds = new Set(items.map((item) => item.id))

  function showFile(file: GitCommitFile): void {
    if (itemIds.has(file.path)) {
      viewerRef.current?.scrollTo({ type: 'item', id: file.path, align: 'start', offset: -8 })
    } else if (file.status !== 'deleted') {
      onOpenFile(file.path)
    }
  }

  const header = (
    <div className="commit-header">
      <h1 className="commit-title">{commit.summary || commit.shortSha}</h1>
      {commit.body && <pre className="commit-body">{commit.body}</pre>}
      <div className="commit-facts">
        <span className="commit-person" title={commit.authorEmail}>
          {commit.authorName}
        </span>
        {commit.coAuthors.map((author) => (
          <span key={author.email} className="commit-person" title={author.email}>
            {author.name}
          </span>
        ))}
        <span className="commit-dot">·</span>
        <span title={absoluteTime(commit.authorDate)}>
          <RelativeTime at={commit.authorDate} />
        </span>
        <span className="commit-dot">·</span>
        <button
          type="button"
          className="commit-sha"
          title={copied ? 'Copied' : `Copy ${commit.sha}`}
          onClick={() => {
            void navigator.clipboard.writeText(commit.sha)
            setCopied(true)
            window.setTimeout(() => setCopied(false), 1200)
          }}
        >
          <code>{commit.shortSha}</code>
          <Copy size={12} strokeWidth={2} aria-hidden="true" />
          {copied && <span className="muted">copied</span>}
        </button>
        {commit.refs.length > 0 && (
          <span className="commit-refs">
            {commit.refs.map((ref) => (
              <span key={ref} className="commit-ref">
                {ref}
              </span>
            ))}
          </span>
        )}
      </div>
      <div className="commit-stats">
        <span>
          {files.length} changed {files.length === 1 ? 'file' : 'files'}
        </span>
        {additions > 0 && <span className="stat-add">+{additions}</span>}
        {deletions > 0 && <span className="stat-del">−{deletions}</span>}
        {detail.patch === null && <span className="muted">Diff too large to show</span>}
      </div>
      <ul className="commit-files">
        {files.map((file) => (
          <li key={file.path}>
            <button
              type="button"
              className={`commit-file git-${file.status}`}
              title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
              onClick={() => showFile(file)}
            >
              <span className="git-letter" title={GIT_TITLE[file.status]}>
                {GIT_LETTER[file.status]}
              </span>
              <span className="commit-file-name">{file.path}</span>
              <span className="commit-file-stats">
                {file.additions === null && file.deletions === null ? (
                  <span className="muted">binary</span>
                ) : (
                  <>
                    {file.additions ? <span className="stat-add">+{file.additions}</span> : null}
                    {file.deletions ? <span className="stat-del">−{file.deletions}</span> : null}
                  </>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )

  return (
    <div className="viewer commit-view">
      <CodeView
        ref={viewerRef}
        items={items}
        options={options}
        style={style}
        className="commit-diffs"
        renderCodeViewHeader={() => header}
      />
    </div>
  )
}
