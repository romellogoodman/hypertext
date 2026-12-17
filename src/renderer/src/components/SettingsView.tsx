import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'

interface Props {
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
  onOpenFile: () => void
}

// The Settings tab. Every control writes straight through to settings.json
// in userData; the app applies changes as they happen.
export function SettingsView({ settings, onChange, onOpenFile }: Props): React.JSX.Element {
  return (
    <div className="settings-view" data-testid="settings">
      <div className="settings-inner">
        <header className="settings-header">
          <h1>Settings</h1>
          <p>
            Saved to <code>settings.json</code> as you change them.{' '}
            <button type="button" className="link" onClick={onOpenFile}>
              Open the file
            </button>
          </p>
        </header>

        <section>
          <h2>Editor</h2>
          <Row
            label="Font size"
            hint="Editor text only. The rest of the window follows the zoom shortcuts."
          >
            <input
              type="number"
              min={8}
              max={40}
              value={settings.fontSize}
              name="fontSize"
              onChange={(event) =>
                onChange({ fontSize: Number(event.target.value) || DEFAULT_SETTINGS.fontSize })
              }
            />
          </Row>
          <Row label="Font family" hint="A CSS font stack. Monospace faces work best.">
            <input
              type="text"
              value={settings.fontFamily}
              name="fontFamily"
              spellCheck={false}
              onChange={(event) => onChange({ fontFamily: event.target.value })}
            />
          </Row>
          <Row label="Word wrap" hint="Wrap long lines instead of scrolling sideways.">
            <Toggle
              checked={settings.wordWrap}
              name="wordWrap"
              onChange={(wordWrap) => onChange({ wordWrap })}
            />
          </Row>
          <Row
            label="Wrap column"
            hint="With word wrap on, wrap at this many characters, or at the editor's width when that is narrower."
          >
            <input
              type="number"
              min={20}
              max={500}
              value={settings.wrapColumn}
              name="wrapColumn"
              onChange={(event) =>
                onChange({ wrapColumn: Number(event.target.value) || DEFAULT_SETTINGS.wrapColumn })
              }
            />
          </Row>
          <Row label="Minimap" hint="The zoomed-out overview at the right edge of the editor.">
            <Toggle
              checked={settings.minimap}
              name="minimap"
              onChange={(minimap) => onChange({ minimap })}
            />
          </Row>
          <Row
            label="Markdown live preview"
            hint="Markdown files open with their markup hidden away from the cursor: headings, emphasis, links, checkboxes, and images show as they would read. ⌥⌘V switches."
          >
            <Toggle
              checked={settings.markdownLivePreview}
              name="markdownLivePreview"
              onChange={(markdownLivePreview) => onChange({ markdownLivePreview })}
            />
          </Row>
        </section>

        <section>
          <h2>Indentation</h2>
          <Row label="Tab size" hint="Width of one indent level, and of a tab character.">
            <select
              value={settings.tabSize}
              name="tabSize"
              onChange={(event) => onChange({ tabSize: Number(event.target.value) })}
            >
              {[1, 2, 3, 4, 6, 8].map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Indent with spaces" hint="Off means the Tab key inserts a tab character.">
            <Toggle
              checked={settings.insertSpaces}
              name="insertSpaces"
              onChange={(insertSpaces) => onChange({ insertSpaces })}
            />
          </Row>
          <Row
            label="Detect from file"
            hint="When a file opens, match its own indentation instead of the settings above."
          >
            <Toggle
              checked={settings.detectIndentation}
              name="detectIndentation"
              onChange={(detectIndentation) => onChange({ detectIndentation })}
            />
          </Row>
        </section>

        <section>
          <h2>Saving</h2>
          <Row
            label="Trim trailing whitespace"
            hint="Remove spaces and tabs at the ends of lines when saving."
          >
            <Toggle
              checked={settings.trimTrailingWhitespace}
              name="trimTrailingWhitespace"
              onChange={(trimTrailingWhitespace) => onChange({ trimTrailingWhitespace })}
            />
          </Row>
          <Row
            label="Insert final newline"
            hint="Make sure the file ends with a line break when saving."
          >
            <Toggle
              checked={settings.insertFinalNewline}
              name="insertFinalNewline"
              onChange={(insertFinalNewline) => onChange({ insertFinalNewline })}
            />
          </Row>
          <Row
            label="Format on save"
            hint="Run Prettier when you save a file it understands with ⌘S. A project's .prettierrc and .prettierignore apply. Autosave never formats."
          >
            <Toggle
              checked={settings.formatOnSave}
              name="formatOnSave"
              onChange={(formatOnSave) => onChange({ formatOnSave })}
            />
          </Row>
          <Row
            label="Autosave"
            hint="Save changed files on their own after you stop typing. Untitled files still ask for a name."
          >
            <select
              value={settings.autosaveDelay}
              name="autosaveDelay"
              onChange={(event) => onChange({ autosaveDelay: Number(event.target.value) })}
            >
              <option value={0}>Off</option>
              <option value={1000}>After 1 second</option>
              <option value={3000}>After 3 seconds</option>
              <option value={10000}>After 10 seconds</option>
            </select>
          </Row>
          <Row
            label="Save when focus leaves"
            hint="Save changed files when you switch tabs, click outside the editor, or leave the app."
          >
            <Toggle
              checked={settings.autosaveOnFocusChange}
              name="autosaveOnFocusChange"
              onChange={(autosaveOnFocusChange) => onChange({ autosaveOnFocusChange })}
            />
          </Row>
        </section>

        <footer className="settings-footer">
          <button
            type="button"
            className="cta secondary"
            onClick={() => onChange({ ...DEFAULT_SETTINGS })}
          >
            Reset to defaults
          </button>
        </footer>
      </div>
    </div>
  )
}

function Row({
  label,
  hint,
  children
}: {
  label: string
  hint: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <label className="settings-row">
      <span className="settings-label">
        <span className="settings-name">{label}</span>
        <span className="settings-hint">{hint}</span>
      </span>
      <span className="settings-control">{children}</span>
    </label>
  )
}

function Toggle({
  checked,
  name,
  onChange
}: {
  checked: boolean
  name: string
  onChange: (value: boolean) => void
}): React.JSX.Element {
  return (
    <input
      type="checkbox"
      name={name}
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
  )
}
