import { Compartment, EditorSelection, EditorState, Prec, type Extension } from '@codemirror/state'
import { EditorView, drawSelection, keymap, highlightActiveLine } from '@codemirror/view'
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import {
  HighlightStyle,
  Language,
  defineLanguageFacet,
  indentUnit,
  syntaxHighlighting
} from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { parser as markdownParser, GFM } from '@lezer/markdown'
import { tags } from '@lezer/highlight'
import type * as monaco from 'monaco-editor'
import type { EditorRuntime } from '../monaco'
import { modelSync } from './sync'
import { livePreview, type LivePreviewOptions } from './decorations'
import { codeHighlight } from './codeHighlight'
import { Mdx } from './mdx'

// A CodeMirror 6 editor for Markdown tabs in live preview, bound to the same
// Monaco model a source tab edits. The language is @lezer/markdown with
// GitHub's extensions (tables, task lists, strikethrough, autolinks), wrapped
// directly so @codemirror/lang-markdown and the HTML language it pulls in
// stay out of the bundle. MDX files add `mdx.ts`, which marks their
// JavaScript and JSX so they show as code.

const facet = defineLanguageFacet({ commentTokens: { block: { open: '<!--', close: '-->' } } })
const markdown = new Language(facet, markdownParser.configure(GFM), [], 'markdown')
const mdx = new Language(facet, markdownParser.configure([GFM, Mdx]), [], 'mdx')

export interface LiveEditorSettings {
  fontSize: number
  /** The editor's monospace font, for code. */
  codeFont: string
  tabSize: number
  insertSpaces: boolean
}

/** Prose in the same face and measure as the reading preview, code in the editor's font. */
function look(settings: LiveEditorSettings): Extension {
  const code = { fontFamily: settings.codeFont, fontSize: '0.92em' }
  return [
    EditorView.theme({
      '&': {
        flex: '1',
        minHeight: '0',
        color: 'var(--fg-editor)',
        backgroundColor: 'var(--bg-editor)',
        fontSize: `${settings.fontSize + 1}px`
      },
      '&.cm-focused': { outline: 'none' },
      '.cm-scroller': {
        fontFamily: 'inherit',
        lineHeight: '1.6',
        overflowX: 'hidden'
      },
      '.cm-content': {
        maxWidth: '760px',
        margin: '0 auto',
        padding: '32px 40px 64px',
        caretColor: 'var(--fg-editor)'
      },
      '.cm-line': { padding: '0' },
      '.cm-cursor': { borderLeftColor: 'var(--fg-editor)' },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: 'var(--bg-active) !important'
      },
      '.cm-activeLine': { backgroundColor: 'transparent' },
      '.cm-selectionMatch': { backgroundColor: 'var(--bg-hover)' },
      '.cm-lp-code, .cm-lp-table': {
        ...code,
        backgroundColor: 'var(--bg-pill)',
        padding: '0 12px'
      },
      '.cm-lp-code-first': { borderRadius: '6px 6px 0 0', paddingTop: '4px' },
      '.cm-lp-code-last': { borderRadius: '0 0 6px 6px', paddingBottom: '4px' },
      '.cm-lp-code-first.cm-lp-code-last': { borderRadius: '6px' },
      '.cm-lp-inline-code': {
        // No padding: the box is cut into a piece per colored token, and
        // padding on each piece would open gaps inside the code.
        ...code,
        backgroundColor: 'var(--bg-pill)',
        borderRadius: '3px'
      },
      '.cm-lp-fence': { color: 'var(--fg-muted)', opacity: '0.6' },
      '.cm-lp-quote': {
        borderLeft: '3px solid var(--border)',
        paddingLeft: '14px !important',
        color: 'var(--fg-muted)'
      },
      '.cm-lp-link': { color: 'var(--accent)', textDecoration: 'underline', cursor: 'text' },
      '.cm-lp-bullet': { color: 'var(--fg-muted)', padding: '0 0.3em' },
      '.cm-lp-task': { margin: '0 0.4em 0 0', verticalAlign: 'middle', cursor: 'pointer' },
      '.cm-lp-rule': {
        display: 'inline-block',
        width: '100%',
        verticalAlign: 'middle',
        borderTop: '1px solid var(--border)'
      },
      '.cm-lp-image': { maxWidth: '100%', verticalAlign: 'bottom', borderRadius: '4px' },
      '.cm-panels': {
        backgroundColor: 'var(--bg-sidebar)',
        color: 'var(--fg-sidebar)',
        fontFamily: 'inherit'
      },
      '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
      '.cm-panel.cm-search input, .cm-panel.cm-search button': { fontSize: '12px' },
      '.cm-searchMatch': { backgroundColor: 'var(--bg-hover)', outline: '1px solid var(--border)' },
      '.cm-searchMatch-selected': { backgroundColor: 'var(--bg-active)' }
    }),
    syntaxHighlighting(
      HighlightStyle.define([
        { tag: tags.heading1, fontSize: '1.8em', fontWeight: '600' },
        { tag: tags.heading2, fontSize: '1.45em', fontWeight: '600' },
        { tag: tags.heading3, fontSize: '1.2em', fontWeight: '600' },
        { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: '600' },
        { tag: tags.strong, fontWeight: '600' },
        { tag: tags.emphasis, fontStyle: 'italic' },
        { tag: tags.strikethrough, textDecoration: 'line-through' },
        { tag: tags.monospace, ...code },
        { tag: [tags.url, tags.link], color: 'var(--accent)' },
        {
          tag: [tags.processingInstruction, tags.meta, tags.contentSeparator],
          color: 'var(--fg-muted)'
        },
        { tag: tags.quote, color: 'var(--fg-muted)' }
      ])
    ),
    EditorState.tabSize.of(settings.tabSize),
    indentUnit.of(settings.insertSpaces ? ' '.repeat(settings.tabSize) : '\t')
  ]
}

export interface LiveEditor {
  view: EditorView
  update(settings: LiveEditorSettings, runtime: EditorRuntime | null, themeId: string): void
  /** Put the cursor on a 1-based line and column, or select a range on one line, and bring it into view. */
  reveal(line: number, column: number, length?: number): void
  destroy(): void
}

export function createLiveEditor(
  parent: HTMLElement,
  model: monaco.editor.ITextModel,
  options: LivePreviewOptions,
  settings: LiveEditorSettings,
  runtime: EditorRuntime | null,
  themeId: string
): LiveEditor {
  const looks = new Compartment()
  const code = new Compartment()
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: model.getValue(),
      extensions: [
        options.mdx ? mdx : markdown,
        EditorView.lineWrapping,
        drawSelection(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        modelSync(model),
        keymap.of([...searchKeymap, ...defaultKeymap, indentWithTab]),
        // Higher precedence so its marks (the inline code box) wrap the colored tokens
        // instead of being split by them.
        Prec.high(livePreview(options)),
        looks.of(look(settings)),
        code.of(runtime ? codeHighlight(runtime, themeId, options.mdx) : [])
      ]
    })
  })
  return {
    view,
    update(next, nextRuntime, nextTheme) {
      view.dispatch({
        effects: [
          looks.reconfigure(look(next)),
          code.reconfigure(nextRuntime ? codeHighlight(nextRuntime, nextTheme, options.mdx) : [])
        ]
      })
    },
    reveal(line, column, length = 0) {
      const target = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)))
      const from = Math.min(target.from + column - 1, target.to)
      const to = Math.min(from + length, target.to)
      view.dispatch({
        selection: EditorSelection.range(from, to),
        effects: EditorView.scrollIntoView(from, { y: 'center' })
      })
      view.focus()
    },
    destroy() {
      view.destroy()
    }
  }
}
