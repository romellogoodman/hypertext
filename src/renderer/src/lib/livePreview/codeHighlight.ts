import { StateEffect, type Extension, type Range } from '@codemirror/state'
import {
  Decoration,
  ViewPlugin,
  type DecorationSet,
  type EditorView,
  type ViewUpdate
} from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import type { BundledLanguage } from 'shiki'
import type { EditorRuntime } from '../monaco'

// Fenced code in a live preview is colored by the editor's own Shiki
// highlighter and theme, the same tokens a Monaco tab or the reading preview
// would show. A grammar not loaded yet is fetched once and the block
// recolors when it lands.

const refresh = StateEffect.define<null>()

/** Fence languages Shiki's bundle does not know; asked once, then left plain. */
const unknown = new Set<string>()
const loading = new Set<string>()

type Span = [from: number, to: number, decoration: Decoration]
const cache = new Map<string, Span[]>()
const marks = new Map<string, Decoration>()

function mark(color: string | undefined, fontStyle: number | undefined): Decoration {
  // Shiki's FontStyle flags: 1 italic, 2 bold, 4 underline.
  const style = [
    color ? `color: ${color}` : '',
    fontStyle && fontStyle & 1 ? 'font-style: italic' : '',
    fontStyle && fontStyle & 2 ? 'font-weight: bold' : ''
  ]
    .filter(Boolean)
    .join('; ')
  let decoration = marks.get(style)
  if (!decoration) {
    decoration = Decoration.mark({ attributes: { style } })
    marks.set(style, decoration)
  }
  return decoration
}

function spans(runtime: EditorRuntime, themeId: string, lang: string, code: string): Span[] {
  const key = `${themeId}\0${lang}\0${code}`
  const hit = cache.get(key)
  if (hit) return hit
  const out: Span[] = []
  const { tokens } = runtime.highlighter.codeToTokens(code, {
    lang: lang as BundledLanguage,
    theme: themeId
  })
  let offset = 0
  for (const line of tokens) {
    for (const token of line) {
      const end = offset + token.content.length
      if (token.content.trim()) out.push([offset, end, mark(token.color, token.fontStyle)])
      offset = end
    }
    offset += 1 // the line break
  }
  if (cache.size > 300) cache.clear()
  cache.set(key, out)
  return out
}

function build(view: EditorView, runtime: EditorRuntime, themeId: string): DecorationSet {
  const { state } = view
  const { highlighter } = runtime
  if (!highlighter.getLoadedThemes().includes(themeId)) return Decoration.none
  const out: Range<Decoration>[] = []
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name !== 'FencedCode') return
        const block = node.node
        // Inside a list or quote every code line carries a prefix, so the
        // offsets would not line up with what Shiki saw. Those stay plain.
        if (block.parent?.name !== 'Document') return false
        const info = block.getChild('CodeInfo')
        const text = block.getChild('CodeText')
        if (!info || !text) return false
        const lang = state.sliceDoc(info.from, info.to).trim().split(/\s+/)[0].toLowerCase()
        if (!lang || unknown.has(lang)) return false
        if (!highlighter.getLoadedLanguages().includes(lang)) {
          if (!loading.has(lang)) {
            loading.add(lang)
            runtime.bridge.loadLanguage(lang as BundledLanguage).then(
              () => {
                loading.delete(lang)
                view.dispatch({ effects: refresh.of(null) })
              },
              () => {
                loading.delete(lang)
                unknown.add(lang)
              }
            )
          }
          return false
        }
        const code = state.sliceDoc(text.from, text.to)
        for (const [start, end, decoration] of spans(runtime, themeId, lang, code)) {
          out.push(decoration.range(text.from + start, text.from + end))
        }
        return false
      }
    })
  }
  return Decoration.set(out, true)
}

export function codeHighlight(runtime: EditorRuntime, themeId: string): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = build(view, runtime, themeId)
      }

      update(update: ViewUpdate): void {
        if (
          update.docChanged ||
          update.viewportChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state) ||
          update.transactions.some((tr) => tr.effects.some((effect) => effect.is(refresh)))
        ) {
          this.decorations = build(update.view, runtime, themeId)
        }
      }
    },
    { decorations: (value) => value.decorations }
  )
}
