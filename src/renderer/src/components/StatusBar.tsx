import { Code, Edit3, Eye, GitBranch } from 'react-feather'
import type { ThemeInfo } from '../lib/monaco'
import { displayName, isVirtual, relativeTo } from '../lib/paths'
import { useGit } from '../lib/workspaceStore'

interface Props {
  root: string | null
  activePath: string | null
  isDirty: boolean
  language: string | null
  /** Active buffer's indentation, or null when nothing is open. */
  indent: { insertSpaces: boolean; tabSize: number } | null
  /** For a Markdown or SVG tab, what it shows now; null for anything else. */
  previewMode: 'editor' | 'preview' | null
  onTogglePreview: () => void
  /** For a Markdown or MDX tab, whether live preview is on; null for anything else. */
  livePreview: boolean | null
  onToggleLivePreview: () => void
  notice: string | null
  themeId: string
  themes: ThemeInfo[]
  onThemeChange: (id: string) => void
  onSwitchBranch: () => void
}

export function StatusBar({
  root,
  activePath,
  isDirty,
  language,
  indent,
  previewMode,
  onTogglePreview,
  livePreview,
  onToggleLivePreview,
  notice,
  themeId,
  themes,
  onThemeChange,
  onSwitchBranch
}: Props): React.JSX.Element {
  const git = useGit()
  const dark = themes.filter((theme) => theme.type === 'dark')
  const light = themes.filter((theme) => theme.type === 'light')
  return (
    <footer className="statusbar">
      {git.repo && git.branch && (
        <button
          type="button"
          className="statusbar-item branch"
          title={git.detached ? 'Detached HEAD. Switch branch' : 'Switch branch (⇧⌘B)'}
          onClick={onSwitchBranch}
        >
          <GitBranch size={12} strokeWidth={2} aria-hidden="true" />
          {git.branch}
          {git.merging && <span className="ab">merging</span>}
          {git.ahead > 0 && <span className="ab">↑{git.ahead}</span>}
          {git.behind > 0 && <span className="ab">↓{git.behind}</span>}
        </button>
      )}
      <span className={`path${notice ? ' notice' : ''}`} title={notice ?? activePath ?? undefined}>
        {notice ??
          (activePath
            ? isVirtual(activePath)
              ? displayName(activePath)
              : relativeTo(root, activePath)
            : root
              ? 'No file open'
              : 'No folder open')}
        {!notice && isDirty && <span className="dirty-mark"> ●</span>}
      </span>
      <div className="right">
        {indent && (
          <button
            type="button"
            className="statusbar-item indent"
            title="Change indentation"
            onClick={() => window.api.showIndentMenu(indent)}
          >
            {indent.insertSpaces ? `Spaces: ${indent.tabSize}` : `Tab Size: ${indent.tabSize}`}
          </button>
        )}
        {language && <span className="language">{language}</span>}
        {livePreview !== null && (
          <button
            type="button"
            className="statusbar-item live-toggle"
            aria-pressed={livePreview}
            title={livePreview ? 'Back to the Markdown source (⌥⌘V)' : 'Edit in live preview (⌥⌘V)'}
            onClick={onToggleLivePreview}
          >
            <Edit3 size={12} strokeWidth={2} aria-hidden="true" />
            Live
          </button>
        )}
        {previewMode && (
          <button
            type="button"
            className="statusbar-item preview-toggle"
            title={
              previewMode === 'preview' ? 'Back to the editor (⌘⇧V)' : 'Show the preview (⌘⇧V)'
            }
            onClick={onTogglePreview}
          >
            {previewMode === 'preview' ? (
              <Code size={12} strokeWidth={2} aria-hidden="true" />
            ) : (
              <Eye size={12} strokeWidth={2} aria-hidden="true" />
            )}
            {previewMode === 'preview' ? 'Edit' : 'Preview'}
          </button>
        )}
        <label className="theme-picker">
          <span className="visually-hidden">Theme</span>
          <select
            className="theme-select"
            value={themeId}
            onChange={(event) => onThemeChange(event.target.value)}
          >
            <optgroup label="Dark">
              {dark.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Light">
              {light.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </div>
    </footer>
  )
}
