import { Fragment } from 'react'
import type { LayoutNode } from '../lib/layout'

interface Props {
  node: LayoutNode
  renderGroup: (id: string) => React.ReactNode
}

// Recursive view of the split tree. Sizes are fractions of the parent.
export function LayoutView({ node, renderGroup }: Props): React.JSX.Element {
  if (node.type === 'group') return <>{renderGroup(node.id)}</>
  return (
    <div className={`split ${node.direction}`} data-split={node.id}>
      {node.children.map((child, index) => (
        <Fragment key={child.id}>
          <div className="split-child" style={{ flexBasis: `${node.sizes[index] * 100}%` }}>
            <LayoutView node={child} renderGroup={renderGroup} />
          </div>
        </Fragment>
      ))}
    </div>
  )
}
