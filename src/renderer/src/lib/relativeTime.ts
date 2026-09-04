// "17 h ago" style labels for the sync button and commit rows. The steps
// follow GitHub Desktop's relative-time component: minutes under an hour,
// hours under a day, days under a week, then a date.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function relativeTime(at: number, now = Date.now()): string {
  const elapsed = Math.max(0, now - at)
  if (elapsed < MINUTE) return 'just now'
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)} d ago`
  const date = new Date(at)
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' })
  })
}

/** How long until the label for `at` could read differently. */
export function relativeTimeRefreshMs(at: number, now = Date.now()): number {
  const elapsed = Math.max(0, now - at)
  if (elapsed < MINUTE) return MINUTE - elapsed
  if (elapsed < HOUR) return MINUTE - (elapsed % MINUTE)
  if (elapsed < DAY) return HOUR - (elapsed % HOUR)
  return DAY - (elapsed % DAY)
}

/** A full date and time for tooltips. */
export function absoluteTime(at: number): string {
  return new Date(at).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}
