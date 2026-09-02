import type { ThemeInfo } from '../lib/monaco'
import { relativeTo } from '../lib/paths'
import type { GitDecorations } from '../lib/git'

interface Props {
  root: string | null
  activePath: string | null
  isDirty: boolean
  language: string | null
  notice: string | null
  git: GitDecorations
  themeId: string
  themes: ThemeInfo[]
  onThemeChange: (id: string) => void
}

export function StatusBar({
  root,
  activePath,
  isDirty,
  language,
  notice,
  git,
  themeId,
  themes,
  onThemeChange
}: Props): React.JSX.Element {
  const dark = themes.filter((theme) => theme.type === 'dark')
  const light = themes.filter((theme) => theme.type === 'light')
  return (
    <footer className="statusbar">
      {git.repo && git.branch && (
        <span className="branch" title="Git branch">
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <path
              d="M5 3v7.5M5 10.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM5 3a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM11 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM11 5.5c0 3-6 2-6 5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
            />
          </svg>
          {git.branch}
          {git.ahead > 0 && <span className="ab">↑{git.ahead}</span>}
          {git.behind > 0 && <span className="ab">↓{git.behind}</span>}
        </span>
      )}
      <span className={`path${notice ? ' notice' : ''}`} title={notice ?? activePath ?? undefined}>
        {notice ??
          (activePath ? relativeTo(root, activePath) : root ? 'No file open' : 'No folder open')}
        {!notice && isDirty && <span className="dirty-mark"> ●</span>}
      </span>
      <div className="right">
        {language && <span className="language">{language}</span>}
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
