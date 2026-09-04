import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type * as monaco from 'monaco-editor'
import {
  MultiFileDiff,
  type DiffFileInput,
  type FileContents,
  type FileDiffOptions
} from '@pierre/diffs/react'
import type { GitDiff } from '@shared/types'
import type { Settings } from '@shared/settings'
import { fileUrl } from '@shared/viewers'
import { AlignJustify, Columns, FileText } from 'react-feather'
import { GIT_LETTER, GIT_TITLE, type GitDecorations } from '../lib/git'
import { basename } from '../lib/paths'
import { useFileVersion } from '../lib/workspaceStore'
import { Keys } from './Keys'

interface Props {
  root: string
  /** Root-relative path of the file whose changes show. */
  relativePath: string
  git: GitDecorations
  /** The file's open buffer, when it has one: the diff then follows unsaved edits. */
  model: monaco.editor.ITextModel | null
  settings: Settings
  themeId: string
  onOpenFile: () => void
  onDiffStyleChange: (style: Settings['diffStyle']) => void
}

function ipcErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
}

/** The buffer's text, updated a moment after typing stops. */
function useModelText(model: monaco.editor.ITextModel | null): string | null {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!model) return () => {}
      let timer = 0
      const subscription = model.onDidChangeContent(() => {
        window.clearTimeout(timer)
        timer = window.setTimeout(onChange, 200)
      })
      return () => {
        window.clearTimeout(timer)
        subscription.dispose()
      }
    },
    [model]
  )
  const version = useSyncExternalStore(subscribe, () => (model ? model.getVersionId() : -1))
  return useMemo(() => (model && version >= 0 ? model.getValue() : null), [model, version])
}

// A diff tab: HEAD's version of one file against the working copy, rendered
// read-only by @pierre/diffs. When the file is open in an editor the right
// side is the live buffer, so the diff follows your typing; otherwise it is
// the file on disk. Enter, or the button in the header, opens the file.
export function DiffView({
  root,
  relativePath,
  git,
  model,
  settings,
  themeId,
  onOpenFile,
  onDiffStyleChange
}: Props): React.JSX.Element {
  const absolute = `${root}/${relativePath}`
  const change = git.change(relativePath)
  const status = change?.status ?? null
  const oldPath = change?.oldPath
  const version = useFileVersion(absolute)
  const [diff, setDiff] = useState<GitDiff | null>(null)
  const [error, setError] = useState<string | null>(null)
  const modelText = useModelText(model)

  // HEAD moving (a commit, a checkout) or the file changing on disk both
  // mean a new answer from git.
  useEffect(() => {
    let cancelled = false
    window.api.gitWorkingDiff(relativePath, oldPath).then(
      (result) => {
        if (cancelled) return
        setDiff(result)
        setError(null)
      },
      (failure) => {
        if (!cancelled) setError(ipcErrorMessage(failure))
      }
    )
    return () => {
      cancelled = true
    }
  }, [relativePath, oldPath, git.head, status, version])

  const newText = modelText ?? diff?.new ?? null
  const oldFile = useMemo<FileContents | null>(
    () =>
      diff && diff.kind === 'text' && diff.old !== null
        ? { name: diff.oldName ?? diff.name, contents: diff.old }
        : null,
    [diff]
  )
  const newFile = useMemo<FileContents | null>(
    () =>
      diff && diff.kind === 'text' && newText !== null
        ? { name: diff.name, contents: newText }
        : null,
    [diff, newText]
  )

  const options = useMemo<FileDiffOptions<undefined, undefined>>(
    () => ({
      theme: themeId,
      diffStyle: settings.diffStyle,
      overflow: settings.wordWrap ? 'wrap' : 'scroll',
      hunkSeparators: 'line-info',
      lineDiffType: 'word-alt',
      tokenizeMaxLineLength: 1000
    }),
    [themeId, settings.diffStyle, settings.wordWrap]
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

  const name = basename(relativePath)
  const actions = (
    <div className="diff-actions">
      <button
        type="button"
        className="diff-action"
        title={settings.diffStyle === 'split' ? 'Show as one column' : 'Show side by side'}
        onClick={() => onDiffStyleChange(settings.diffStyle === 'split' ? 'unified' : 'split')}
      >
        {settings.diffStyle === 'split' ? (
          <AlignJustify size={13} strokeWidth={2} aria-hidden="true" />
        ) : (
          <Columns size={13} strokeWidth={2} aria-hidden="true" />
        )}
        {settings.diffStyle === 'split' ? 'Unified' : 'Split'}
      </button>
      <button
        type="button"
        className="diff-action"
        title="Open the file in the editor"
        onClick={onOpenFile}
      >
        <FileText size={13} strokeWidth={2} aria-hidden="true" />
        Open File
        <Keys accelerator="Enter" />
      </button>
    </div>
  )

  let body: React.ReactNode
  if (error) {
    body = <div className="diff-message">{error}</div>
  } else if (!diff) {
    body = null
  } else if (diff.kind === 'image') {
    body = (
      <div className="image-diff">
        <figure>
          <figcaption>Before</figcaption>
          {diff.old !== null ? (
            <img src={fileUrl(absolute, 0, 'HEAD')} alt={`${name} before`} draggable={false} />
          ) : (
            <div className="image-none">No image</div>
          )}
        </figure>
        <figure>
          <figcaption>After</figcaption>
          {diff.new !== null ? (
            <img src={fileUrl(absolute, version)} alt={`${name} after`} draggable={false} />
          ) : (
            <div className="image-none">Deleted</div>
          )}
        </figure>
      </div>
    )
  } else if (diff.kind === 'binary') {
    body = (
      <div className="diff-message">
        <p>This binary file changed.</p>
        <button
          type="button"
          className="cta secondary"
          onClick={() => window.api.revealInFinder(absolute)}
        >
          Reveal in Finder
        </button>
      </div>
    )
  } else if (diff.kind === 'too-large') {
    body = <div className="diff-message">This file is too large to diff here.</div>
  } else if (oldFile === null && newFile === null) {
    body = <div className="diff-message">{name} does not exist on disk or in the last commit.</div>
  } else if (
    oldFile &&
    newFile &&
    oldFile.contents === newFile.contents &&
    oldFile.name === newFile.name
  ) {
    body = <div className="diff-message">No changes since the last commit.</div>
  } else {
    // The component wants to know which side is missing at the type level.
    const input: DiffFileInput =
      oldFile && newFile
        ? { oldFile, newFile }
        : oldFile
          ? { oldFile, newFile: null }
          : { oldFile: null, newFile: newFile as FileContents }
    body = (
      <MultiFileDiff
        {...input}
        options={options}
        style={style}
        className="diff-file"
        renderHeaderMetadata={() => actions}
      />
    )
  }

  return (
    <div
      className="viewer diff-view"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target === event.currentTarget) {
          event.preventDefault()
          onOpenFile()
        }
      }}
    >
      {diff && diff.kind !== 'text' && (
        <div className="diff-bar">
          <span
            className={`git-letter git-${status ?? 'modified'}`}
            title={status ? GIT_TITLE[status] : undefined}
          >
            {status ? GIT_LETTER[status] : ''}
          </span>
          <span className="diff-name">{relativePath}</span>
          {actions}
        </div>
      )}
      {body}
    </div>
  )
}
