import { useEffect, useMemo, useRef, useState } from 'react'
import { Marked } from 'marked'
import DOMPurify from 'dompurify'
import type * as monaco from 'monaco-editor'
import type { BundledLanguage } from 'shiki'
import { fileUrl } from '@shared/viewers'
import type { EditorRuntime } from '../lib/monaco'
import { dirname, resolveRelative } from '../lib/paths'
import { useFileVersion } from '../lib/workspaceStore'

interface Props {
  path: string
  model: monaco.editor.ITextModel
  runtime: EditorRuntime | null
  themeId: string
  onOpenFile: (path: string) => void
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i

function hasScheme(url: string): boolean {
  return SCHEME.test(url) || url.startsWith('//')
}

function decodePath(url: string): string {
  try {
    return decodeURI(url)
  } catch {
    return url
  }
}

/** Fence languages Shiki's bundle does not know; asked once, then left plain. */
const unknownGrammars = new Set<string>()

/**
 * GitHub's heading slug: lowercase, drop punctuation, spaces to hyphens, and a
 * numeric suffix for repeats, so `#section` links written for GitHub work here.
 */
function addHeadingIds(root: ParentNode): void {
  const seen = new Map<string, number>()
  for (const heading of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    if (heading.id) continue
    const base = (heading.textContent ?? '')
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{N}\p{M} _-]/gu, '')
      .replace(/ /g, '-')
    if (!base) continue
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    heading.id = count === 0 ? base : `${base}-${count}`
  }
}

// Rendered Markdown in the same tab as the editor (Toggle Markdown Preview).
// It follows the buffer, not the disk, so unsaved edits show. Fenced code is
// colored by the editor's Shiki highlighter once its grammar is loaded and
// renders plain until then. Everything is sanitized before it lands in the
// page; images relative to the file load through the `hypertext-file:`
// scheme, links to other files open as tabs, and `#section` links scroll to
// the heading with that GitHub-style id.
export function MarkdownView({
  path,
  model,
  runtime,
  themeId,
  onOpenFile
}: Props): React.JSX.Element {
  const [text, setText] = useState(() => model.getValue())
  const [grammarTick, setGrammarTick] = useState(0)
  const version = useFileVersion(path)
  const bodyRef = useRef<HTMLElement>(null)

  useEffect(() => {
    let timer = 0
    const subscription = model.onDidChangeContent(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setText(model.getValue()), 150)
    })
    return () => {
      window.clearTimeout(timer)
      subscription.dispose()
    }
  }, [model])

  const rendered = useMemo(() => {
    const missing: string[] = []
    const parser = new Marked({
      gfm: true,
      renderer: {
        code({ text: code, lang }) {
          const language = (lang ?? '').trim().split(/\s+/)[0]
          if (!runtime || !language || unknownGrammars.has(language)) return false
          const { highlighter } = runtime
          if (!highlighter.getLoadedThemes().includes(themeId)) return false
          if (!highlighter.getLoadedLanguages().includes(language)) {
            missing.push(language)
            return false
          }
          return highlighter.codeToHtml(code, { lang: language, theme: themeId })
        }
      }
    })
    return { html: parser.parse(text, { async: false }), missing }
    // grammarTick re-renders once a grammar has loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, runtime, themeId, grammarTick])

  useEffect(() => {
    if (!runtime || rendered.missing.length === 0) return
    for (const language of new Set(rendered.missing)) {
      runtime.bridge.loadLanguage(language as BundledLanguage).then(
        () => setGrammarTick((tick) => tick + 1),
        () => {
          unknownGrammars.add(language)
          setGrammarTick((tick) => tick + 1)
        }
      )
    }
  }, [rendered.missing, runtime])

  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const fragment = DOMPurify.sanitize(rendered.html, { RETURN_DOM_FRAGMENT: true })
    const dir = dirname(path)
    for (const image of fragment.querySelectorAll('img')) {
      const src = image.getAttribute('src') ?? ''
      if (!src || hasScheme(src)) continue
      image.setAttribute('src', fileUrl(resolveRelative(dir, decodePath(src)), version))
    }
    addHeadingIds(fragment)
    body.replaceChildren(fragment)
  }, [rendered.html, path, version])

  function scrollToAnchor(fragment: string): void {
    const body = bodyRef.current
    if (!body) return
    const id = decodePath(fragment)
    if (!id) {
      body.parentElement?.scrollTo({ top: 0 })
      return
    }
    const target =
      body.querySelector(`[id="${CSS.escape(id)}"]`) ??
      body.querySelector(`[id="${CSS.escape(id.toLowerCase())}"]`) ??
      body.querySelector(`a[name="${CSS.escape(id)}"]`)
    target?.scrollIntoView({ block: 'start' })
  }

  function onClick(event: React.MouseEvent<HTMLElement>): void {
    const anchor = event.target instanceof Element ? event.target.closest('a') : null
    if (!anchor) return
    event.preventDefault()
    const href = anchor.getAttribute('href') ?? ''
    if (!href) return
    if (href.startsWith('#')) {
      scrollToAnchor(href.slice(1))
      return
    }
    if (hasScheme(href)) {
      // Main's window-open handler sends this to the default browser.
      window.open(href)
      return
    }
    const target = decodePath(href.split(/[#?]/)[0])
    if (target) onOpenFile(resolveRelative(dirname(path), target))
  }

  return (
    <div className="viewer markdown-view">
      <article className="markdown-body" ref={bodyRef} onClick={onClick} />
    </div>
  )
}
