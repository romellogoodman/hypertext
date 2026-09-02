import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import {
  MAX_MATCHES,
  type SearchDone,
  type SearchFileResult,
  type SearchMatch,
  type SearchOptions
} from '@shared/search'
import { basename } from '../lib/paths'
import { badgeFor } from '../lib/fileBadges'

export interface SearchFocusRequest {
  query?: string
  include?: string
}

export interface SearchViewHandle {
  /** Show the input, optionally prefill it, and focus it. */
  focus(request?: SearchFocusRequest): void
}

export interface ReplaceAllArgs {
  query: string
  options: SearchOptions
  replacement: string
  /** Relative paths with matches. */
  paths: string[]
  matchCount: number
}

interface Props {
  ref?: Ref<SearchViewHandle>
  root: string | null
  onOpenMatch: (relativePath: string, match: SearchMatch) => void
  onReplaceAll: (args: ReplaceAllArgs) => Promise<void>
}

const DEFAULT_OPTIONS: SearchOptions = {
  matchCase: false,
  wholeWord: false,
  regex: false,
  include: '',
  exclude: ''
}

const DEBOUNCE_MS = 250
const PREVIEW_BEFORE = 40
const PREVIEW_AFTER = 90

// The sidebar's Search view: query and options, streamed results grouped by
// file, and Replace All. Search runs in main; this component only renders.
export function SearchView({ ref, root, onOpenMatch, onReplaceAll }: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [options, setOptions] = useState<SearchOptions>(DEFAULT_OPTIONS)
  const [showReplace, setShowReplace] = useState(false)
  const [showFilters, setShowFilters] = useState(false)
  const [results, setResults] = useState<SearchFileResult[]>([])
  const [done, setDone] = useState<SearchDone | null>(null)
  const [searching, setSearching] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [selected, setSelected] = useState<string | null>(null)
  const [runToken, setRunToken] = useState(0)
  const searchId = useRef(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useImperativeHandle(ref, () => ({
    focus(request) {
      if (request?.query !== undefined && request.query !== '') setQuery(request.query)
      if (request?.include !== undefined) {
        setOptions((current) => ({ ...current, include: request.include ?? '' }))
        setShowFilters(true)
      }
      const input = inputRef.current
      if (input) {
        input.focus()
        input.select()
      }
    }
  }))

  // Debounced search. Everything, including clearing, happens inside the
  // timer so no state is set synchronously in the effect.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const id = ++searchId.current
      setResults([])
      setDone(null)
      setCollapsed(new Set())
      if (!query || !root) {
        setSearching(false)
        return
      }
      setSearching(true)
      window.api.search({ id, query, options })
    }, DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [query, options, root, runToken])

  useEffect(() => {
    const offResults = window.api.onSearchResults((batch) => {
      if (batch.id !== searchId.current) return
      setResults((current) => [...current, ...batch.files])
    })
    const offDone = window.api.onSearchDone((finished) => {
      if (finished.id !== searchId.current) return
      setDone(finished)
      setSearching(false)
    })
    return () => {
      offResults()
      offDone()
    }
  }, [])

  const matchCount = useMemo(
    () => results.reduce((sum, file) => sum + file.matches.length, 0),
    [results]
  )

  const status = !query
    ? ''
    : searching && results.length === 0
      ? 'Searching…'
      : results.length === 0
        ? 'No results'
        : `${matchCount} ${matchCount === 1 ? 'result' : 'results'} in ${results.length} ${results.length === 1 ? 'file' : 'files'}${done?.truncated ? ` (showing the first ${MAX_MATCHES})` : ''}`

  async function replaceAll(): Promise<void> {
    if (!results.length) return
    await onReplaceAll({
      query,
      options,
      replacement,
      paths: results.map((file) => file.path),
      matchCount
    })
    setRunToken((token) => token + 1)
  }

  function toggleOption(key: 'matchCase' | 'wholeWord' | 'regex'): void {
    setOptions((current) => ({ ...current, [key]: !current[key] }))
  }

  return (
    <div className="search-view">
      <header className="panel-header">
        <h2>Search</h2>
        <div className="panel-actions">
          <IconButton title="Refresh" onClick={() => setRunToken((token) => token + 1)}>
            <path d="M13 8a5 5 0 1 1-1.5-3.6M13 3v2.5h-2.5" />
          </IconButton>
          <IconButton
            title="Clear Search Results"
            onClick={() => {
              setQuery('')
              setReplacement('')
            }}
          >
            <path d="M3 4h10M6 4V2.5h4V4M5 4l.5 9h5l.5-9" />
          </IconButton>
          <IconButton
            title="Collapse All"
            onClick={() => setCollapsed(new Set(results.map((file) => file.path)))}
          >
            <path d="M3 3h10v10H3zM5.5 8h5" />
          </IconButton>
        </div>
      </header>

      <div className="search-form">
        <button
          type="button"
          className={`search-expander${showReplace ? ' open' : ''}`}
          title="Toggle Replace"
          aria-expanded={showReplace}
          onClick={() => setShowReplace((value) => !value)}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              d="M6 4l4 4-4 4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <div className="search-fields">
          <div className="search-field">
            <input
              ref={inputRef}
              className="search-input"
              type="text"
              placeholder="Search"
              value={query}
              spellCheck={false}
              autoComplete="off"
              aria-label="Search"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') setRunToken((token) => token + 1)
              }}
            />
            <div className="search-toggles">
              <Toggle
                title="Match Case"
                active={options.matchCase}
                onClick={() => toggleOption('matchCase')}
              >
                Aa
              </Toggle>
              <Toggle
                title="Match Whole Word"
                active={options.wholeWord}
                onClick={() => toggleOption('wholeWord')}
              >
                <u>ab</u>
              </Toggle>
              <Toggle
                title="Use Regular Expression"
                active={options.regex}
                onClick={() => toggleOption('regex')}
              >
                .*
              </Toggle>
            </div>
          </div>
          {showReplace && (
            <div className="search-field">
              <input
                className="replace-input"
                type="text"
                placeholder="Replace"
                value={replacement}
                spellCheck={false}
                autoComplete="off"
                aria-label="Replace"
                onChange={(event) => setReplacement(event.target.value)}
              />
              <div className="search-toggles">
                <Toggle
                  title="Replace All"
                  active={false}
                  disabled={!results.length}
                  onClick={() => void replaceAll()}
                >
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                    <path
                      d="M2 5h6l-1.5-1.5M8 5L6.5 6.5M14 11H8l1.5-1.5M8 11l1.5 1.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </Toggle>
              </div>
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        className="search-filters-toggle"
        title="Toggle Search Details"
        aria-expanded={showFilters}
        onClick={() => setShowFilters((value) => !value)}
      >
        ···
      </button>
      {showFilters && (
        <div className="search-filters">
          <label>
            <span>files to include</span>
            <input
              type="text"
              value={options.include}
              placeholder="e.g. src, *.ts"
              spellCheck={false}
              onChange={(event) =>
                setOptions((current) => ({ ...current, include: event.target.value }))
              }
            />
          </label>
          <label>
            <span>files to exclude</span>
            <input
              type="text"
              value={options.exclude}
              placeholder="e.g. dist, *.min.js"
              spellCheck={false}
              onChange={(event) =>
                setOptions((current) => ({ ...current, exclude: event.target.value }))
              }
            />
          </label>
        </div>
      )}

      {status && <div className="search-status">{status}</div>}

      <ul className="search-results">
        {results.map((file) => {
          const isCollapsed = collapsed.has(file.path)
          const badge = badgeFor(basename(file.path))
          const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : ''
          return (
            <li key={file.path} className="search-file">
              <button
                type="button"
                className="search-file-row"
                onClick={() =>
                  setCollapsed((current) => {
                    const next = new Set(current)
                    if (next.has(file.path)) next.delete(file.path)
                    else next.add(file.path)
                    return next
                  })
                }
              >
                <span className="icon-slot">
                  <svg
                    className={`chevron${isCollapsed ? '' : ' open'}`}
                    viewBox="0 0 16 16"
                    width="16"
                    height="16"
                    aria-hidden="true"
                  >
                    <path
                      d="M6 4l4 4-4 4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </span>
                {badge && (
                  <span className="badge" style={{ color: badge.color }} aria-hidden="true">
                    {badge.label}
                  </span>
                )}
                <span className="search-file-name">{basename(file.path)}</span>
                {dir && <span className="search-file-dir">{dir}</span>}
                <span className="search-count">{file.matches.length}</span>
              </button>
              {!isCollapsed && (
                <ul>
                  {file.matches.map((match) => {
                    const key = `${file.path}:${match.line}:${match.column}`
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          className={`search-match${selected === key ? ' selected' : ''}`}
                          title={`Line ${match.line}`}
                          onClick={() => {
                            setSelected(key)
                            onOpenMatch(file.path, match)
                          }}
                        >
                          <Preview match={match} />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Preview({ match }: { match: SearchMatch }): React.JSX.Element {
  const start = match.column - 1
  const end = start + match.length
  const from = Math.max(0, start - PREVIEW_BEFORE)
  const to = Math.min(match.text.length, end + PREVIEW_AFTER)
  return (
    <>
      {from > 0 && '…'}
      {match.text.slice(from, start).trimStart()}
      <mark>{match.text.slice(start, end)}</mark>
      {match.text.slice(end, to)}
      {to < match.text.length && '…'}
    </>
  )
}

function Toggle({
  title,
  active,
  disabled,
  onClick,
  children
}: {
  title: string
  active: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={`search-toggle${active ? ' active' : ''}`}
      title={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function IconButton({
  title,
  onClick,
  children
}: {
  title: string
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button type="button" className="icon-button" title={title} onClick={onClick}>
      <svg
        viewBox="0 0 16 16"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {children}
      </svg>
    </button>
  )
}
