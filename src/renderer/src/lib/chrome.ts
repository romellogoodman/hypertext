import type { ThemeRegistrationResolved } from 'shiki'

// Derives CSS custom properties for the app chrome (sidebar, status bar,
// buttons) from a VS Code theme so the whole window follows the editor theme.
// VS Code themes are allowed to omit most workbench colors, so every value has
// a fallback chain that ends in something computed from the editor colors.

interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

function parseHex(hex: string | undefined): Rgba | null {
  if (!hex) return null
  let h = hex.trim()
  if (h.startsWith('#')) h = h.slice(1)
  if (h.length === 3 || h.length === 4) {
    h = h
      .split('')
      .map((c) => c + c)
      .join('')
  }
  if (h.length !== 6 && h.length !== 8) return null
  const n = Number.parseInt(h, 16)
  if (Number.isNaN(n)) return null
  if (h.length === 6) return { r: n >> 16, g: (n >> 8) & 255, b: n & 255, a: 1 }
  return { r: n >>> 24, g: (n >>> 16) & 255, b: (n >>> 8) & 255, a: (n & 255) / 255 }
}

function css({ r, g, b, a }: Rgba): string {
  return a >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${a.toFixed(3)})`
}

function withAlpha(hex: string, alpha: number): string {
  const c = parseHex(hex)
  return c ? css({ ...c, a: alpha }) : hex
}

/** Mix a color toward white (amount > 0) or black (amount < 0). */
function shade(hex: string, amount: number): string {
  const c = parseHex(hex)
  if (!c) return hex
  const target = amount > 0 ? 255 : 0
  const t = Math.abs(amount)
  const mixChannel = (v: number): number => Math.round(v + (target - v) * t)
  return css({ r: mixChannel(c.r), g: mixChannel(c.g), b: mixChannel(c.b), a: 1 })
}

function luminance(hex: string): number {
  const c = parseHex(hex)
  return c ? 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b : 128
}

export function applyChromeTheme(theme: ThemeRegistrationResolved): void {
  const colors: Record<string, string | undefined> = theme.colors ?? {}
  const dark = theme.type !== 'light'
  const pick = (...keys: string[]): string | undefined => {
    for (const key of keys) if (colors[key]) return colors[key]
    return undefined
  }

  const editorBg = pick('editor.background') ?? (dark ? '#1e1e1e' : '#ffffff')
  const editorFg = pick('editor.foreground', 'foreground') ?? (dark ? '#d4d4d4' : '#333333')
  const sidebarBg = pick('sideBar.background') ?? shade(editorBg, dark ? 0.04 : -0.03)
  const sidebarFg = pick('sideBar.foreground', 'foreground') ?? editorFg
  const border =
    pick('sideBar.border', 'panel.border', 'editorGroup.border', 'contrastBorder') ??
    withAlpha(editorFg, 0.12)
  const accent = pick('focusBorder', 'button.background', 'textLink.foreground') ?? '#3b82f6'

  // Two opinions borrowed from @pierre/trees: a selection color equal to the
  // sidebar's own background is invisible (some themes ship that), so fall
  // through to the focus color; and the hover fallback follows the sidebar's
  // real luminance, not the theme's declared type.
  const rawSelection = pick('list.activeSelectionBackground')
  const selection =
    rawSelection && rawSelection.toLowerCase() === sidebarBg.toLowerCase()
      ? pick('list.focusBackground', 'editor.selectionBackground')
      : (rawSelection ?? pick('list.inactiveSelectionBackground', 'editor.selectionBackground'))
  const sidebarDark = luminance(sidebarBg) < 0.5

  // The window background sits behind the inset sidebar and editor panels.
  // Use the darkest chrome color the theme defines, then push it a little
  // further so both panels read as raised against it.
  const chromeCandidates = [
    pick('activityBar.background'),
    pick('titleBar.activeBackground'),
    sidebarBg,
    editorBg
  ].filter((value): value is string => Boolean(value))
  const darkest = chromeCandidates.sort((a, b) => luminance(a) - luminance(b))[0]
  const appBg = shade(darkest, dark ? -0.25 : -0.035)
  const tabsBg = pick('editorGroupHeader.tabsBackground') ?? sidebarBg

  const vars: Record<string, string> = {
    '--bg-editor': editorBg,
    '--fg-editor': editorFg,
    '--bg-sidebar': sidebarBg,
    '--fg-sidebar': sidebarFg,
    '--fg-muted':
      pick('descriptionForeground', 'sideBarTitle.foreground') ?? withAlpha(sidebarFg, 0.6),
    '--border': border,
    '--bg-hover':
      pick('list.hoverBackground') ?? withAlpha(sidebarDark ? '#ffffff' : '#000000', 0.07),
    '--bg-active': selection ?? withAlpha(accent, 0.3),
    '--fg-active': pick('list.activeSelectionForeground') ?? sidebarFg,
    '--bg-app': appBg,
    '--bg-pill': pick('commandCenter.background') ?? withAlpha(editorFg, 0.07),
    '--bg-tabs': tabsBg,
    '--bg-tab-active': pick('tab.activeBackground') ?? editorBg,
    '--bg-tab-inactive': pick('tab.inactiveBackground') ?? tabsBg,
    '--fg-tab-active': pick('tab.activeForeground') ?? editorFg,
    '--fg-tab-inactive': pick('tab.inactiveForeground') ?? withAlpha(editorFg, 0.6),
    '--tab-active-border': pick('tab.activeBorderTop', 'tab.activeBorder') ?? accent,
    '--bg-status': pick('statusBar.background') ?? appBg,
    '--bg-dropdown':
      pick('quickInput.background', 'editorWidget.background', 'dropdown.background') ?? sidebarBg,
    '--fg-dropdown': pick('quickInput.foreground', 'editorWidget.foreground') ?? sidebarFg,
    '--bg-list-focus':
      pick('quickInputList.focusBackground', 'list.activeSelectionBackground') ??
      withAlpha(accent, 0.3),
    '--fg-list-focus':
      pick('quickInputList.focusForeground', 'list.activeSelectionForeground') ?? sidebarFg,
    '--bg-keycap': pick('keybindingLabel.background') ?? withAlpha(editorFg, 0.1),
    '--border-keycap': pick('keybindingLabel.border') ?? withAlpha(editorFg, 0.2),
    '--fg-keycap': pick('keybindingLabel.foreground') ?? sidebarFg,
    '--shadow': dark ? 'rgb(0 0 0 / 0.5)' : 'rgb(0 0 0 / 0.16)',
    '--git-modified':
      pick('gitDecoration.modifiedResourceForeground') ?? (dark ? '#e2c08d' : '#895503'),
    '--git-added': pick('gitDecoration.addedResourceForeground') ?? (dark ? '#81b88b' : '#587c0c'),
    '--git-untracked':
      pick('gitDecoration.untrackedResourceForeground') ?? (dark ? '#73c991' : '#007100'),
    '--git-renamed':
      pick('gitDecoration.renamedResourceForeground') ?? (dark ? '#73c991' : '#007100'),
    '--git-deleted':
      pick('gitDecoration.deletedResourceForeground') ?? (dark ? '#c74e39' : '#ad0707'),
    '--git-conflict':
      pick('gitDecoration.conflictingResourceForeground') ?? (dark ? '#e4676b' : '#ad0707'),
    '--git-ignored': pick('gitDecoration.ignoredResourceForeground') ?? withAlpha(sidebarFg, 0.45),
    '--fg-status': pick('statusBar.foreground') ?? withAlpha(sidebarFg, 0.8),
    '--accent': accent,
    '--bg-button': pick('button.background') ?? accent,
    '--fg-button': pick('button.foreground') ?? '#ffffff',
    '--bg-input': pick('dropdown.background', 'input.background') ?? sidebarBg,
    '--fg-input': pick('dropdown.foreground', 'input.foreground') ?? sidebarFg,
    '--border-input': pick('dropdown.border', 'input.border') ?? border
  }

  const style = document.documentElement.style
  for (const [name, value] of Object.entries(vars)) style.setProperty(name, value)
  style.colorScheme = dark ? 'dark' : 'light'
}
