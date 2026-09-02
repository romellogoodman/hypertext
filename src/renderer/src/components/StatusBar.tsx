import { GitBranch } from 'react-feather'
import type { ThemeInfo } from '../lib/monaco'
import { displayName, isUntitled, relativeTo } from '../lib/paths'
import { useGit } from '../lib/workspaceStore'

interface Props {
  root: string | null
  activePath: string | null
  isDirty: boolean
  language: string | null
  notice: string | null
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
  themeId,
  themes,
  onThemeChange
}: Props): React.JSX.Element {
  const git = useGit()
  const dark = themes.filter((theme) => theme.type === 'dark')
  const light = themes.filter((theme) => theme.type === 'light')
  return (
    <footer className="statusbar">
      {git.repo && git.branch && (
        <span className="branch" title="Git branch">
          <GitBranch size={12} strokeWidth={2} aria-hidden="true" />
          {git.branch}
          {git.ahead > 0 && <span className="ab">↑{git.ahead}</span>}
          {git.behind > 0 && <span className="ab">↓{git.behind}</span>}
        </span>
      )}
      <span className={`path${notice ? ' notice' : ''}`} title={notice ?? activePath ?? undefined}>
        {notice ??
          (activePath
            ? isUntitled(activePath)
              ? displayName(activePath)
              : relativeTo(root, activePath)
            : root
              ? 'No file open'
              : 'No folder open')}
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
