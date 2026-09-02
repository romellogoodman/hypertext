import type * as monacoNs from 'monaco-editor'
import type { BundledLanguage, BundledTheme, Highlighter, ThemeRegistrationResolved } from 'shiki'
import { EncodedTokenMetadata, INITIAL, type StateStack } from 'shiki/textmate'

// vscode-textmate's FontStyle is a const enum, unusable under isolatedModules.
const FONT_ITALIC = 1
const FONT_BOLD = 2
const FONT_UNDERLINE = 4
const FONT_STRIKETHROUGH = 8

// Shiki grammars and themes wired into Monaco, on demand. Adapted from
// @shikijs/monaco (MIT), which wires everything loaded at call time in one
// go; this version registers a lazy tokens-provider factory per language and
// loads themes when they are first selected, so boot only pays for what is
// on screen.

const TOKENIZE_MAX_LINE_LENGTH = 20_000
const TOKENIZE_TIME_LIMIT_MS = 500

class TokenizerState implements monacoNs.languages.IState {
  constructor(readonly ruleStack: StateStack) {}

  clone(): TokenizerState {
    return new TokenizerState(this.ruleStack)
  }

  equals(other: monacoNs.languages.IState): boolean {
    return other instanceof TokenizerState && other.ruleStack === this.ruleStack
  }
}

function normalizeColor(color: string | string[] | undefined): string | undefined {
  if (Array.isArray(color)) color = color[0]
  if (!color) return undefined
  color = (color.charCodeAt(0) === 35 ? color.slice(1) : color).toLowerCase()
  if (color.length === 3 || color.length === 4) {
    color = color
      .split('')
      .map((c) => c + c)
      .join('')
  }
  return color
}

const VALID_FONT_STYLES = ['italic', 'bold', 'underline', 'strikethrough']

function normalizeFontStyleString(fontStyle: string | undefined): string {
  if (!fontStyle) return ''
  const styles = new Set(
    fontStyle
      .split(/[\s,]+/)
      .map((style) => style.trim().toLowerCase())
      .map((style) => (style === 'line-through' ? 'strikethrough' : style))
  )
  return VALID_FONT_STYLES.filter((style) => styles.has(style)).join(' ')
}

function fontStyleBitsToString(fontStyle: number): string {
  if (fontStyle <= 0) return ''
  const styles: string[] = []
  if (fontStyle & FONT_ITALIC) styles.push('italic')
  if (fontStyle & FONT_BOLD) styles.push('bold')
  if (fontStyle & FONT_UNDERLINE) styles.push('underline')
  if (fontStyle & FONT_STRIKETHROUGH) styles.push('strikethrough')
  return styles.join(' ')
}

function colorStyleKey(color: string, fontStyle: string): string {
  return fontStyle ? `${color}|${fontStyle}` : color
}

export function textmateThemeToMonacoTheme(
  theme: ThemeRegistrationResolved
): monacoNs.editor.IStandaloneThemeData {
  const rules: monacoNs.editor.ITokenThemeRule[] = []
  const settings = theme.settings ?? theme.tokenColors ?? []
  for (const { scope, settings: { foreground, background, fontStyle } = {} } of settings) {
    if (!foreground && !background && !fontStyle) continue
    const scopes = Array.isArray(scope) ? scope : scope ? [scope] : []
    for (const token of scopes) {
      rules.push({
        token,
        foreground: normalizeColor(foreground),
        background: normalizeColor(background),
        fontStyle: normalizeFontStyleString(fontStyle)
      })
    }
  }
  const colors = Object.fromEntries(
    Object.entries(theme.colors ?? {}).map(([key, value]) => [key, `#${normalizeColor(value)}`])
  )
  return { base: theme.type === 'light' ? 'vs' : 'vs-dark', inherit: false, colors, rules }
}

export class ShikiMonacoBridge {
  private colorMap: string[] = []
  private scopeByColorStyle = new Map<string, string>()
  private loading = new Map<string, Promise<void>>()

  constructor(
    readonly highlighter: Highlighter,
    private readonly monaco: typeof monacoNs
  ) {}

  /** Load the theme if needed, define it in Monaco, and make it current. */
  async useTheme(id: string): Promise<void> {
    if (!this.highlighter.getLoadedThemes().includes(id)) {
      await this.highlighter.loadTheme(id as BundledTheme)
    }
    const monacoTheme = textmateThemeToMonacoTheme(this.highlighter.getTheme(id))
    this.monaco.editor.defineTheme(id, monacoTheme)
    const { colorMap } = this.highlighter.setTheme(id)
    this.colorMap = colorMap
    this.scopeByColorStyle.clear()
    for (const rule of monacoTheme.rules) {
      const color = normalizeColor(rule.foreground)
      if (!color) continue
      const key = colorStyleKey(color, normalizeFontStyleString(rule.fontStyle))
      if (!this.scopeByColorStyle.has(key)) this.scopeByColorStyle.set(key, rule.token)
    }
    this.monaco.editor.setTheme(id)
  }

  /** Load a grammar once; concurrent callers share the promise. */
  loadLanguage(lang: BundledLanguage): Promise<void> {
    if (this.highlighter.getLoadedLanguages().includes(lang)) return Promise.resolve()
    let pending = this.loading.get(lang)
    if (!pending) {
      pending = this.highlighter.loadLanguage(lang).finally(() => this.loading.delete(lang))
      this.loading.set(lang, pending)
    }
    return pending
  }

  /** A Monaco tokens provider backed by Shiki's grammar for `lang`. */
  tokensProvider(lang: BundledLanguage): monacoNs.languages.TokensProvider {
    return {
      getInitialState: () => new TokenizerState(INITIAL),
      tokenize: (line, state) => {
        if (line.length >= TOKENIZE_MAX_LINE_LENGTH) {
          return { endState: state, tokens: [{ startIndex: 0, scopes: '' }] }
        }
        const ruleStack = (state as TokenizerState).ruleStack
        const result = this.highlighter
          .getLanguage(lang)
          .tokenizeLine2(line, ruleStack, TOKENIZE_TIME_LIMIT_MS)
        const tokens: monacoNs.languages.IToken[] = []
        for (let j = 0; j < result.tokens.length / 2; j++) {
          const startIndex = result.tokens[2 * j]
          const metadata = result.tokens[2 * j + 1]
          const color = normalizeColor(
            this.colorMap[EncodedTokenMetadata.getForeground(metadata)] ?? ''
          )
          const fontStyle = fontStyleBitsToString(EncodedTokenMetadata.getFontStyle(metadata))
          const scopes = color
            ? (this.scopeByColorStyle.get(colorStyleKey(color, fontStyle)) ?? '')
            : ''
          tokens.push({ startIndex, scopes })
        }
        return { endState: new TokenizerState(result.ruleStack), tokens }
      }
    }
  }
}
