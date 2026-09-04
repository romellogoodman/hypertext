import { useEffect, useState } from 'react'
import { absoluteTime, relativeTime, relativeTimeRefreshMs } from '../lib/relativeTime'

/** "17 h ago", re-rendered on its own when the label would change. */
export function RelativeTime({
  at,
  prefix = ''
}: {
  at: number
  prefix?: string
}): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setTimeout(() => setNow(Date.now()), relativeTimeRefreshMs(at, now))
    return () => window.clearTimeout(timer)
  }, [at, now])

  return (
    <span className="relative-time" title={absoluteTime(at)}>
      {prefix}
      {relativeTime(at, now)}
    </span>
  )
}
