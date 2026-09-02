import type { ThemeInfo } from '../lib/monaco'
import { relativeTo } from '../lib/paths'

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
  const dark = themes.filter((theme) => theme.type === 'dark')
  const light = themes.filter((theme) => theme.type === 'light')
  return (
    <footer className="statusbar">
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
