// Editor groups arranged in a split tree. Leaves are groups (a tab list and
// an active tab); inner nodes split their children in a row or a column with
// fractional sizes. Every function here is pure and returns a new layout.

export type Direction = 'row' | 'column'
export type Side = 'left' | 'right' | 'top' | 'bottom'

export interface Group {
  id: string
  paths: string[]
  active: string | null
}

export type LayoutNode =
  | { type: 'group'; id: string }
  | { type: 'split'; id: string; direction: Direction; children: LayoutNode[]; sizes: number[] }

export interface Layout {
  root: LayoutNode
  groups: Record<string, Group>
  activeGroup: string
}

const MIN_SIZE = 0.1

export function newId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`
}

export function initialLayout(): Layout {
  const id = newId('group')
  return {
    root: { type: 'group', id },
    groups: { [id]: { id, paths: [], active: null } },
    activeGroup: id
  }
}

/** Group ids in visual order (depth first, left to right, top to bottom). */
export function groupOrder(node: LayoutNode): string[] {
  return node.type === 'group' ? [node.id] : node.children.flatMap(groupOrder)
}

export function allOpenPaths(layout: Layout): string[] {
  const seen = new Set<string>()
  for (const id of groupOrder(layout.root))
    for (const path of layout.groups[id].paths) seen.add(path)
  return [...seen]
}

export function groupsHolding(layout: Layout, path: string): string[] {
  return groupOrder(layout.root).filter((id) => layout.groups[id].paths.includes(path))
}

export function activePathOf(layout: Layout): string | null {
  return layout.groups[layout.activeGroup]?.active ?? null
}

// Post-order: children first, then the node itself, so a replacement that
// wraps the original node is never visited again.
function mapNode(node: LayoutNode, fn: (node: LayoutNode) => LayoutNode): LayoutNode {
  if (node.type === 'split') {
    return fn({ ...node, children: node.children.map((child) => mapNode(child, fn)) })
  }
  return fn(node)
}

function withGroup(layout: Layout, id: string, update: (group: Group) => Group): Layout {
  return { ...layout, groups: { ...layout.groups, [id]: update(layout.groups[id]) } }
}

export function openInGroup(layout: Layout, groupId: string, path: string, index?: number): Layout {
  const next = withGroup(layout, groupId, (group) => {
    if (group.paths.includes(path)) return { ...group, active: path }
    const paths = [...group.paths]
    paths.splice(index ?? paths.length, 0, path)
    return { ...group, paths, active: path }
  })
  return { ...next, activeGroup: groupId }
}

export function activateInGroup(layout: Layout, groupId: string, path: string): Layout {
  if (!layout.groups[groupId]?.paths.includes(path)) return layout
  return {
    ...withGroup(layout, groupId, (group) => ({ ...group, active: path })),
    activeGroup: groupId
  }
}

/** Remove one group from the tree, collapsing splits left with a single child. */
export function removeGroup(layout: Layout, id: string): Layout {
  const order = groupOrder(layout.root)
  if (order.length <= 1) return layout
  const prune = (node: LayoutNode): LayoutNode | null => {
    if (node.type === 'group') return node.id === id ? null : node
    const kept: LayoutNode[] = []
    const sizes: number[] = []
    node.children.forEach((child, i) => {
      const pruned = prune(child)
      if (pruned) {
        kept.push(pruned)
        sizes.push(node.sizes[i])
      }
    })
    if (kept.length === 0) return null
    if (kept.length === 1) return kept[0]
    const total = sizes.reduce((sum, size) => sum + size, 0)
    return { ...node, children: kept, sizes: sizes.map((size) => size / total) }
  }
  const root = prune(layout.root)
  if (!root) return layout
  const groups = { ...layout.groups }
  delete groups[id]
  let activeGroup = layout.activeGroup
  if (activeGroup === id) {
    const index = order.indexOf(id)
    activeGroup = order[index - 1] ?? order[index + 1] ?? groupOrder(root)[0]
  }
  return { root, groups, activeGroup }
}

/** Close a tab in one group. An emptied group closes unless it is the last one. */
export function closeInGroup(layout: Layout, groupId: string, path: string): Layout {
  const group = layout.groups[groupId]
  if (!group || !group.paths.includes(path)) return layout
  const index = group.paths.indexOf(path)
  const paths = group.paths.filter((candidate) => candidate !== path)
  const active =
    group.active === path ? (paths[Math.min(index, paths.length - 1)] ?? null) : group.active
  const next = withGroup(layout, groupId, () => ({ ...group, paths, active }))
  if (paths.length === 0 && groupOrder(layout.root).length > 1) return removeGroup(next, groupId)
  return next
}

/** Move a tab between groups, or reorder within one. */
export function moveTab(
  layout: Layout,
  path: string,
  from: string,
  to: string,
  index?: number
): Layout {
  if (from === to) {
    const group = layout.groups[from]
    const original = group.paths.indexOf(path)
    const without = group.paths.filter((candidate) => candidate !== path)
    // `index` counts the dragged tab too; removing it shifts later slots by one.
    const wanted = index === undefined ? without.length : index > original ? index - 1 : index
    const at = Math.min(Math.max(0, wanted), without.length)
    without.splice(at, 0, path)
    return {
      ...withGroup(layout, from, () => ({ ...group, paths: without, active: path })),
      activeGroup: from
    }
  }
  const source = layout.groups[from]
  const sourceIndex = source.paths.indexOf(path)
  const sourcePaths = source.paths.filter((candidate) => candidate !== path)
  const sourceActive =
    source.active === path
      ? (sourcePaths[Math.min(sourceIndex, sourcePaths.length - 1)] ?? null)
      : source.active
  let next = withGroup(layout, from, () => ({
    ...source,
    paths: sourcePaths,
    active: sourceActive
  }))
  next = openInGroup(next, to, path, index)
  if (sourcePaths.length === 0) next = removeGroup(next, from)
  return next
}

/**
 * Split `targetId` on `side`, putting `path` alone in the new group. When
 * `from` is given the tab is moved out of that group (which closes if it
 * empties); otherwise the file is duplicated into the new group.
 */
export function splitGroup(
  layout: Layout,
  targetId: string,
  side: Side,
  path: string,
  from?: string
): Layout {
  const direction: Direction = side === 'left' || side === 'right' ? 'row' : 'column'
  const before = side === 'left' || side === 'top'
  const id = newId('group')
  const leaf: LayoutNode = { type: 'group', id }
  let inserted = false
  const root = mapNode(layout.root, (node) => {
    if (inserted || node.type !== 'split') return node
    const at = node.children.findIndex((child) => child.type === 'group' && child.id === targetId)
    if (at < 0 || node.direction !== direction) return node
    inserted = true
    const children = [...node.children]
    const sizes = [...node.sizes]
    const half = sizes[at] / 2
    sizes[at] = half
    children.splice(before ? at : at + 1, 0, leaf)
    sizes.splice(before ? at : at + 1, 0, half)
    return { ...node, children, sizes }
  })
  const finalRoot = inserted
    ? root
    : mapNode(root, (node) =>
        node.type === 'group' && node.id === targetId
          ? {
              type: 'split',
              id: newId('split'),
              direction,
              children: before ? [leaf, node] : [node, leaf],
              sizes: [0.5, 0.5]
            }
          : node
      )
  let next: Layout = {
    root: finalRoot,
    groups: { ...layout.groups, [id]: { id, paths: [path], active: path } },
    activeGroup: id
  }
  if (from && from !== id) {
    const source = next.groups[from]
    if (source) {
      const paths = source.paths.filter((candidate) => candidate !== path)
      const index = source.paths.indexOf(path)
      const active =
        source.active === path ? (paths[Math.min(index, paths.length - 1)] ?? null) : source.active
      next = withGroup(next, from, () => ({ ...source, paths, active }))
      if (paths.length === 0) next = removeGroup(next, from)
    }
  }
  return next
}

export function setSplitSizes(layout: Layout, splitId: string, sizes: number[]): Layout {
  const clamped = sizes.map((size) => Math.max(MIN_SIZE, size))
  const total = clamped.reduce((sum, size) => sum + size, 0)
  const normalized = clamped.map((size) => size / total)
  return {
    ...layout,
    root: mapNode(layout.root, (node) =>
      node.type === 'split' && node.id === splitId ? { ...node, sizes: normalized } : node
    )
  }
}

/** Rewrite every path (rename, move) across all groups. */
export function remapPaths(layout: Layout, remap: (path: string) => string): Layout {
  const groups: Record<string, Group> = {}
  for (const [id, group] of Object.entries(layout.groups)) {
    groups[id] = {
      ...group,
      paths: group.paths.map(remap),
      active: group.active ? remap(group.active) : null
    }
  }
  return { ...layout, groups }
}

/** Drop paths that no longer exist (deleted files), closing emptied groups. */
export function withoutPaths(layout: Layout, gone: (path: string) => boolean): Layout {
  let next = layout
  for (const id of groupOrder(layout.root)) {
    for (const path of layout.groups[id].paths) {
      if (gone(path)) next = closeInGroup(next, id, path)
    }
  }
  return next
}

// ---- persistence (paths stored relative to the folder root) ----

export interface SavedLayout {
  root: LayoutNode
  groups: Record<string, { paths: string[]; active: string | null }>
  activeGroup: string
}

export function serializeLayout(layout: Layout, toRelative: (path: string) => string): SavedLayout {
  const groups: SavedLayout['groups'] = {}
  for (const [id, group] of Object.entries(layout.groups)) {
    groups[id] = {
      paths: group.paths.map(toRelative),
      active: group.active ? toRelative(group.active) : null
    }
  }
  return { root: layout.root, groups, activeGroup: layout.activeGroup }
}

/** Rebuild a layout, keeping only the paths `exists` approves. Null if nothing usable. */
export function deserializeLayout(
  saved: SavedLayout,
  toAbsolute: (path: string) => string,
  exists: (absolute: string) => boolean
): Layout | null {
  if (!saved || typeof saved !== 'object' || !saved.root || !saved.groups) return null
  const groups: Record<string, Group> = {}
  for (const id of groupOrder(saved.root)) {
    const group = saved.groups[id]
    if (!group) return null
    const paths = group.paths.map(toAbsolute).filter(exists)
    const active = group.active ? toAbsolute(group.active) : null
    groups[id] = {
      id,
      paths,
      active: active && paths.includes(active) ? active : (paths[0] ?? null)
    }
  }
  let layout: Layout = {
    root: saved.root,
    groups,
    activeGroup: groups[saved.activeGroup] ? saved.activeGroup : groupOrder(saved.root)[0]
  }
  // Groups whose files all vanished close, unless it is the only group.
  for (const id of groupOrder(layout.root)) {
    if (layout.groups[id].paths.length === 0 && groupOrder(layout.root).length > 1) {
      layout = removeGroup(layout, id)
    }
  }
  return layout
}
