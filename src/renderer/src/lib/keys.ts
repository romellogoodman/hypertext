// Turns Electron accelerator strings ("CmdOrCtrl+Shift+P") into keycap
// tokens for display: ["⇧", "⌘", "P"] on macOS, ["Ctrl", "Shift", "P"] elsewhere.

const isMac = window.api.platform === 'darwin'

const MAC_MODIFIERS: Record<string, string> = {
  Control: '⌃',
  Ctrl: '⌃',
  Alt: '⌥',
  Option: '⌥',
  Shift: '⇧',
  CmdOrCtrl: '⌘',
  CommandOrControl: '⌘',
  Cmd: '⌘',
  Command: '⌘',
  Super: '⌘',
  Meta: '⌘'
}

const MAC_KEYS: Record<string, string> = {
  Left: '←',
  Right: '→',
  Up: '↑',
  Down: '↓',
  Enter: '↩',
  Return: '↩',
  Escape: 'Esc',
  Esc: 'Esc',
  Backspace: '⌫',
  Delete: '⌦',
  Tab: '⇥',
  Space: '␣',
  Plus: '+'
}

const MAC_ORDER = ['⌃', '⌥', '⇧', '⌘']

export function acceleratorKeys(accelerator: string): string[] {
  const parts = accelerator.split('+')
  if (!isMac) {
    return parts.map((part) =>
      part === 'CmdOrCtrl' || part === 'CommandOrControl'
        ? 'Ctrl'
        : part === 'Option'
          ? 'Alt'
          : part
    )
  }
  const modifiers: string[] = []
  let key = ''
  for (const part of parts) {
    if (MAC_MODIFIERS[part]) modifiers.push(MAC_MODIFIERS[part])
    else key = MAC_KEYS[part] ?? part.toUpperCase()
  }
  modifiers.sort((a, b) => MAC_ORDER.indexOf(a) - MAC_ORDER.indexOf(b))
  return [...modifiers, key]
}

/** True when the platform's primary modifier (⌘ or Ctrl) is held. */
export function hasPrimaryModifier(event: KeyboardEvent): boolean {
  return isMac ? event.metaKey : event.ctrlKey
}
