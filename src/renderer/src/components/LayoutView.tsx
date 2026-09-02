import { Fragment, useRef } from 'react'
import type { LayoutNode } from '../lib/layout'

interface Props {
  node: LayoutNode
  renderGroup: (id: string) => React.ReactNode
  onResize: (splitId: string, sizes: number[]) => void
}

const MIN = 0.1

// Recursive view of the split tree. Sizes are fractions of the parent; a
// sash between siblings drags the boundary and reports new fractions.
export function LayoutView({ node, renderGroup, onResize }: Props): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  if (node.type === 'group') return <>{renderGroup(node.id)}</>

  function startDrag(index: number, event: React.PointerEvent<HTMLDivElement>): void {
    const container = containerRef.current
    if (container === null || node.type !== 'split') return
    event.preventDefault()
    const horizontal = node.direction === 'row'
    const total = horizontal ? container.clientWidth : container.clientHeight
    const origin = horizontal ? event.clientX : event.clientY
    const startSizes = [...node.sizes]
    const pair = startSizes[index] + startSizes[index + 1]
    document.body.classList.add(horizontal ? 'resizing-x' : 'resizing-y')
    const move = (moveEvent: PointerEvent): void => {
      const delta = ((horizontal ? moveEvent.clientX : moveEvent.clientY) - origin) / total
      const first = Math.min(pair - MIN, Math.max(MIN, startSizes[index] + delta))
      const sizes = [...startSizes]
      sizes[index] = first
      sizes[index + 1] = pair - first
      onResize(node.id, sizes)
    }
    const stop = (): void => {
      document.body.classList.remove('resizing-x', 'resizing-y')
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }

  return (
    <div className={`split ${node.direction}`} data-split={node.id} ref={containerRef}>
      {node.children.map((child, index) => (
        <Fragment key={child.id}>
          {index > 0 && (
            <div
              className={`sash ${node.direction}`}
              role="separator"
              aria-orientation={node.direction === 'row' ? 'vertical' : 'horizontal'}
              onPointerDown={(event) => startDrag(index - 1, event)}
            />
          )}
          <div className="split-child" style={{ flexBasis: `${node.sizes[index] * 100}%` }}>
            <LayoutView node={child} renderGroup={renderGroup} onResize={onResize} />
          </div>
        </Fragment>
      ))}
    </div>
  )
}
