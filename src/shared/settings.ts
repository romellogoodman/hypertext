// User settings, stored as JSON in userData/settings.json and edited through
// the Settings tab (Cmd+,). Every field has a default so a missing or partial
// file still yields a complete object.

export interface Settings {
  fontSize: number
  fontFamily: string
  wordWrap: boolean
  /** With word wrap on, wrap at this many characters, or at the editor's width when that is narrower. */
  wrapColumn: number
  minimap: boolean
  tabSize: number
  insertSpaces: boolean
  /** Guess tabs versus spaces and the width from a file's content when it opens. */
  detectIndentation: boolean
  trimTrailingWhitespace: boolean
  insertFinalNewline: boolean
  /** Run Prettier on files it understands when you save with Cmd+S. Autosave never formats. */
  formatOnSave: boolean
  /** 0 is off; otherwise save a changed file this many milliseconds after the last edit. */
  autosaveDelay: number
  /** Save changed files when the editor loses focus: a tab switch, a click elsewhere, or the app going to the background. */
  autosaveOnFocusChange: boolean
  /** How a diff lays out: two columns, or one with removals above additions. */
  diffStyle: 'split' | 'unified'
  /** Markdown tabs open in live preview: the markup hides away from the cursor. */
  markdownLivePreview: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  fontSize: 13,
  fontFamily: '"SF Mono", Menlo, Monaco, "JetBrains Mono", "Fira Code", Consolas, monospace',
  wordWrap: false,
  wrapColumn: 80,
  minimap: true,
  tabSize: 2,
  insertSpaces: true,
  detectIndentation: true,
  trimTrailingWhitespace: false,
  insertFinalNewline: false,
  formatOnSave: false,
  autosaveDelay: 0,
  autosaveOnFocusChange: false,
  diffStyle: 'split',
  markdownLivePreview: false
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

/** Merge whatever was read from disk with the defaults, clamping bad values. */
export function normalizeSettings(raw: unknown): Settings {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    fontSize: num(source.fontSize, DEFAULT_SETTINGS.fontSize, 8, 40),
    fontFamily:
      typeof source.fontFamily === 'string' && source.fontFamily.trim()
        ? source.fontFamily
        : DEFAULT_SETTINGS.fontFamily,
    wordWrap: bool(source.wordWrap, DEFAULT_SETTINGS.wordWrap),
    wrapColumn: num(source.wrapColumn, DEFAULT_SETTINGS.wrapColumn, 20, 500),
    minimap: bool(source.minimap, DEFAULT_SETTINGS.minimap),
    tabSize: num(source.tabSize, DEFAULT_SETTINGS.tabSize, 1, 8),
    insertSpaces: bool(source.insertSpaces, DEFAULT_SETTINGS.insertSpaces),
    detectIndentation: bool(source.detectIndentation, DEFAULT_SETTINGS.detectIndentation),
    trimTrailingWhitespace: bool(
      source.trimTrailingWhitespace,
      DEFAULT_SETTINGS.trimTrailingWhitespace
    ),
    insertFinalNewline: bool(source.insertFinalNewline, DEFAULT_SETTINGS.insertFinalNewline),
    formatOnSave: bool(source.formatOnSave, DEFAULT_SETTINGS.formatOnSave),
    autosaveDelay: num(source.autosaveDelay, DEFAULT_SETTINGS.autosaveDelay, 0, 60_000),
    autosaveOnFocusChange: bool(
      source.autosaveOnFocusChange,
      DEFAULT_SETTINGS.autosaveOnFocusChange
    ),
    diffStyle: source.diffStyle === 'unified' ? 'unified' : 'split',
    markdownLivePreview: bool(source.markdownLivePreview, DEFAULT_SETTINGS.markdownLivePreview)
  }
}
