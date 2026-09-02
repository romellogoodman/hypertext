import { Keys } from './Keys'

export interface Hint {
  label: string
  accelerator: string
}

interface Props {
  title?: string
  detail?: string
  hints?: Hint[]
  children?: React.ReactNode
}

// The editor panel when nothing is open: a faint mark, optional title, and a
// short list of label plus keycap pairs.
export function EmptyState({ title, detail, hints, children }: Props): React.JSX.Element {
  return (
    <div className="empty">
      <div className="empty-inner">
        <svg className="watermark" viewBox="0 0 24 24" width="160" height="160" aria-hidden="true">
          <g
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="16 18 22 12 16 6" />
            <polyline points="8 6 2 12 8 18" />
          </g>
        </svg>
        {title && <h1>{title}</h1>}
        {detail && <p>{detail}</p>}
        {hints && hints.length > 0 && (
          <dl className="hints">
            {hints.map((hint) => (
              <div className="hint" key={hint.label}>
                <dt>{hint.label}</dt>
                <dd>
                  <Keys accelerator={hint.accelerator} />
                </dd>
              </div>
            ))}
          </dl>
        )}
        {children}
      </div>
    </div>
  )
}
