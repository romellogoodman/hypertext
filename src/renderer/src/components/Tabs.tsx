import { useEffect, useRef } from 'react'
import { basename } from '../lib/paths'

interface Props {
  paths: string[]
  activePath: string | null
  dirty: Set<string>
  conflicts: Set<string>
  onSelect: (path: string) => void
  onClose: (path: string) => void
}

function parentName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.length > 1 ? parts[parts.length - 2] : ''
}

export function Tabs({
  paths,
  activePath,
  dirty,
  conflicts,
  onSelect,
  onClose
}: Props): React.JSX.Element | null {
  const activeRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activePath])

  if (paths.length === 0) return null

  // Two open files with the same name get their parent folder as a hint.
  const nameCounts = new Map<string, number>()
  for (const path of paths) {
    const name = basename(path)
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
  }

  return (
    <div className="tabs" role="tablist">
      {paths.map((path) => {
        const name = basename(path)
        const active = path === activePath
        const isDirty = dirty.has(path)
        const conflict = conflicts.has(path)
        const className = ['tab', active && 'active', isDirty && 'dirty', conflict && 'conflict']
          .filter(Boolean)
          .join(' ')
        return (
          <div
            key={path}
            ref={active ? activeRef : undefined}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            className={className}
            title={
              conflict
                ? `${path}
Changed on disk since you opened it`
                : path
            }
            onClick={() => onSelect(path)}
            onAuxClick={(event) => {
              if (event.button === 1) onClose(path)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') onSelect(path)
            }}
          >
            <span className="tab-name">{name}</span>
            {(nameCounts.get(name) ?? 0) > 1 && (
              <span className="tab-hint">{parentName(path)}</span>
            )}
            {conflict && (
              <svg
                className="tab-warning"
                viewBox="0 0 16 16"
                width="14"
                height="14"
                aria-label="Changed on disk"
              >
                <path
                  d="M8 2.5l6 11H2z M8 6.5v3.5 M8 12v.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </svg>
            )}
            <button
              type="button"
              className="tab-close"
              aria-label={`Close ${name}`}
              tabIndex={-1}
              onClick={(event) => {
                event.stopPropagation()
                onClose(path)
              }}
            >
              <span className="dot" aria-hidden="true" />
              <svg className="x" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                <path
                  d="M4.5 4.5l7 7m0-7l-7 7"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        )
      })}
    </div>
  )
}
