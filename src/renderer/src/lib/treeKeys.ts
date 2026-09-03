// Keyboard navigation over the rendered tree rows. Collapsed folders render
// no children, so DOM order is visible order and no separate row model is
// needed. The behavior (one Tab stop, Left to the parent, Right to expand)
// follows what @pierre/trees does; the code is ours.

export const ROW_SELECTOR = '.node[data-path]'

export function treeRows(body: HTMLElement): HTMLElement[] {
  return Array.from(body.querySelectorAll<HTMLElement>(ROW_SELECTOR))
}

function parentRow(row: HTMLElement): HTMLElement | null {
  const parentItem = row.closest('li')?.parentElement?.closest('li')
  return parentItem?.querySelector<HTMLElement>(`:scope > ${ROW_SELECTOR}`) ?? null
}

/** The row Tab should land on: the active file if it is showing, else the first row. */
export function entryRow(body: HTMLElement): HTMLElement | null {
  return (
    body.querySelector<HTMLElement>('.node.active') ?? body.querySelector<HTMLElement>(ROW_SELECTOR)
  )
}

/** Move focus for one key press on the tree. Returns true when the key was used. */
export function handleTreeKey(body: HTMLElement, key: string): boolean {
  const current = document.activeElement
  if (!(current instanceof HTMLElement) || !current.matches(ROW_SELECTOR)) return false
  const rows = treeRows(body)
  const index = rows.indexOf(current)
  const isDirectory = current.dataset.dir === 'true'
  const expanded = current.dataset.expanded === 'true'
  switch (key) {
    case 'ArrowDown':
      rows[Math.min(index + 1, rows.length - 1)]?.focus()
      return true
    case 'ArrowUp':
      rows[Math.max(index - 1, 0)]?.focus()
      return true
    case 'Home':
      rows[0]?.focus()
      return true
    case 'End':
      rows[rows.length - 1]?.focus()
      return true
    case 'ArrowRight':
      if (isDirectory && !expanded) current.click()
      else rows[index + 1]?.focus()
      return true
    case 'ArrowLeft':
      if (isDirectory && expanded) current.click()
      else parentRow(current)?.focus()
      return true
    default:
      return false
  }
}
