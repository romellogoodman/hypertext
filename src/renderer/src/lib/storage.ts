// Tiny localStorage wrapper. Everything hypertext persists between launches
// (last folder, theme) goes through here, namespaced under `hypertext.`.

const PREFIX = 'hypertext.'

export function loadSetting(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key)
  } catch {
    return null
  }
}

export function saveSetting(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(PREFIX + key)
    else localStorage.setItem(PREFIX + key, value)
  } catch {
    // Storage can be unavailable or full. Losing a preference is fine.
  }
}
