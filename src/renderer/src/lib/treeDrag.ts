import { dirname } from './paths'

// Moving files and folders by dragging a row onto a folder. One session per
// sidebar: it remembers what is being dragged, highlights the folder a drop
// would land in, opens a collapsed folder after hovering it, and scrolls the
// list when the pointer nears its top or bottom edge. Native HTML5 drag and
// drop, so the same events also carry tab drags and OS file drops; those are
// told apart by the data type.
//
// `isSelfOrDescendantDrop` and `edgeScrollDelta` are adapted from
// @pierre/trees (The Pierre Computer Company, Apache 2.0):
// packages/trees/src/model/dragAndDrop.ts and src/render/FileTreeView.tsx.
// See agent_docs/borrowed.md and THIRD_PARTY_NOTICES.md.

export const DRAG_TYPE = 'application/x-hypertext-path'
const HOVER_OPEN_MS = 800
const EDGE_THRESHOLD = 40
const EDGE_MAX_SPEED = 18

/** A folder cannot be dropped into itself or anything beneath it. */
export function isSelfOrDescendantDrop(from: string, targetDir: string): boolean {
  return targetDir === from || targetDir.startsWith(`${from}/`)
}

/** Pixels to scroll per event while the pointer sits within the edge bands. */
export function edgeScrollDelta(clientY: number, rect: DOMRect): number {
  const top = clientY - rect.top
  if (top < EDGE_THRESHOLD) {
    return -Math.ceil(((EDGE_THRESHOLD - Math.max(0, top)) / EDGE_THRESHOLD) * EDGE_MAX_SPEED)
  }
  const bottom = rect.bottom - clientY
  if (bottom < EDGE_THRESHOLD) {
    return Math.ceil(((EDGE_THRESHOLD - Math.max(0, bottom)) / EDGE_THRESHOLD) * EDGE_MAX_SPEED)
  }
  return 0
}

interface DropSpot {
  /** Directory a drop here lands in. */
  dir: string
  /** Element to highlight: the folder row or segment, or null for the root. */
  target: HTMLElement | null
}

/** Where a drop over `element` would land: a folder row (or one segment of a
 *  flattened chain), a file row's parent folder, or the root for empty space. */
function dropSpot(element: EventTarget | null, body: HTMLElement, root: string): DropSpot {
  const hit = element instanceof Element ? element.closest<HTMLElement>('[data-path]') : null
  if (!hit) return { dir: root, target: null }
  if (hit.dataset.dir === 'true') return { dir: hit.dataset.path ?? root, target: hit }
  const parent = hit.dataset.parent ?? root
  if (parent === root) return { dir: root, target: null }
  const row = body.querySelector<HTMLElement>(
    `.node[data-dir="true"][data-path="${CSS.escape(parent)}"]`
  )
  return { dir: parent, target: row }
}

export class TreeDragSession {
  source: string | null = null
  private highlighted: HTMLElement | null = null
  private sourceRow: HTMLElement | null = null
  private hoverTarget: HTMLElement | null = null
  private hoverTimer: number | null = null

  start(path: string, row: HTMLElement, event: DragEvent): void {
    this.source = path
    this.sourceRow = row
    if (event.dataTransfer) {
      event.dataTransfer.setData(DRAG_TYPE, path)
      event.dataTransfer.setData('text/plain', path)
      event.dataTransfer.effectAllowed = 'move'
    }
    row.classList.add('dragging')
  }

  static carries(event: DragEvent): boolean {
    return event.dataTransfer?.types.includes(DRAG_TYPE) ?? false
  }

  /** Called for every dragover inside the body. Returns the directory a drop
   *  would land in, or null when this drop is not allowed. */
  over(event: DragEvent, body: HTMLElement, root: string): string | null {
    if (!this.source) return null
    const spot = dropSpot(event.target, body, root)
    const allowed =
      !isSelfOrDescendantDrop(this.source, spot.dir) && dirname(this.source) !== spot.dir
    this.highlight(allowed ? spot.target : null, body, allowed && spot.target === null)
    this.scheduleOpen(allowed ? spot.target : null)
    const delta = edgeScrollDelta(event.clientY, body.getBoundingClientRect())
    if (delta !== 0) body.scrollTop += delta
    return allowed ? spot.dir : null
  }

  /** The pointer left the body (not just moved between its children). */
  leave(event: DragEvent, body: HTMLElement): void {
    if (event.relatedTarget instanceof Node && body.contains(event.relatedTarget)) return
    this.highlight(null, body, false)
    this.scheduleOpen(null)
  }

  end(body: HTMLElement): void {
    this.highlight(null, body, false)
    this.scheduleOpen(null)
    this.sourceRow?.classList.remove('dragging')
    this.sourceRow = null
    this.source = null
  }

  private highlight(target: HTMLElement | null, body: HTMLElement, root: boolean): void {
    if (this.highlighted !== target) {
      this.highlighted?.classList.remove('drop-target')
      target?.classList.add('drop-target')
      this.highlighted = target
    }
    body.classList.toggle('drop-root', root)
  }

  // Hovering a collapsed folder for a moment opens it, so a drop can reach
  // folders deeper down. Clicking the row is what a mouse would do.
  private scheduleOpen(target: HTMLElement | null): void {
    const candidate = target && target.dataset.expanded === 'false' ? target : null
    if (candidate === this.hoverTarget) return
    if (this.hoverTimer !== null) window.clearTimeout(this.hoverTimer)
    this.hoverTimer = null
    this.hoverTarget = candidate
    if (!candidate) return
    this.hoverTimer = window.setTimeout(() => {
      this.hoverTimer = null
      if (this.hoverTarget === candidate && candidate.isConnected) candidate.click()
    }, HOVER_OPEN_MS)
  }
}
