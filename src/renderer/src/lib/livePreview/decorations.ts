import { type EditorState, type Extension, type Range } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import type { SyntaxNodeRef } from '@lezer/common'

// Live preview, the way Obsidian does it: the Markdown stays the text being
// edited, and decorations hide its markup wherever the cursor is not. A
// heading's `#`, emphasis stars, a link's brackets and URL, and a quote's `>`
// disappear until the selection touches them; task markers become
// checkboxes, bullets become dots, rules and images render in place. Only
// the visible part of the document is walked, and the walk reruns when the
// text, the viewport, the selection, or focus changes.

export interface LivePreviewOptions {
  /** A URL the page can load for an image written relative to the file. */
  resolveImage: (src: string) => string
  /** Follow a link's target: another file, a `#heading`, or a URL. */
  openLink: (href: string) => void
  /** The file is MDX: its JavaScript and JSX show as code. */
  mdx: boolean
}

class CheckboxWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly at: number
  ) {
    super()
  }

  eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked && other.at === this.at
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'cm-lp-task'
    box.checked = this.checked
    box.addEventListener('mousedown', (event) => event.preventDefault())
    box.addEventListener('click', (event) => {
      event.preventDefault()
      // The character between the brackets: `[ ]` or `[x]`.
      view.dispatch({
        changes: { from: this.at + 1, to: this.at + 2, insert: this.checked ? ' ' : 'x' },
        userEvent: 'input.toggle'
      })
    })
    return box
  }

  ignoreEvent(): boolean {
    return true
  }
}

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true
  }

  toDOM(): HTMLElement {
    const dot = document.createElement('span')
    dot.className = 'cm-lp-bullet'
    dot.textContent = '•'
    return dot
  }
}

class RuleWidget extends WidgetType {
  eq(): boolean {
    return true
  }

  toDOM(): HTMLElement {
    const rule = document.createElement('span')
    rule.className = 'cm-lp-rule'
    return rule
  }
}

class ImageWidget extends WidgetType {
  constructor(
    private readonly src: string,
    private readonly alt: string
  ) {
    super()
  }

  eq(other: ImageWidget): boolean {
    return other.src === this.src && other.alt === this.alt
  }

  toDOM(): HTMLElement {
    const image = document.createElement('img')
    image.className = 'cm-lp-image'
    image.src = this.src
    image.alt = this.alt
    return image
  }
}

const bullet = Decoration.replace({ widget: new BulletWidget() })
const rule = Decoration.replace({ widget: new RuleWidget() })
const hidden = Decoration.replace({})
const quoteLine = Decoration.line({ class: 'cm-lp-quote' })
const codeLine = Decoration.line({ class: 'cm-lp-code' })
const codeFirst = Decoration.line({ class: 'cm-lp-code cm-lp-code-first' })
const codeLast = Decoration.line({ class: 'cm-lp-code cm-lp-code-last' })
const codeOnly = Decoration.line({ class: 'cm-lp-code cm-lp-code-first cm-lp-code-last' })
const tableLine = Decoration.line({ class: 'cm-lp-table' })
const fence = Decoration.mark({ class: 'cm-lp-fence' })
const inlineCode = Decoration.mark({ class: 'cm-lp-inline-code' })

/** Whether the selection overlaps or sits at the edge of a range, while the editor has focus. */
function touches(state: EditorState, focused: boolean, from: number, to: number): boolean {
  if (!focused) return false
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from)
}

/** Whether the selection is on any of the lines a range spans. */
function touchesLines(state: EditorState, focused: boolean, from: number, to: number): boolean {
  return touches(state, focused, state.doc.lineAt(from).from, state.doc.lineAt(to).to)
}

/** Line decorations for every line a node spans. */
function eachLine(
  state: EditorState,
  node: SyntaxNodeRef,
  out: Range<Decoration>[],
  pick: (line: number, first: number, last: number) => Decoration
): void {
  const first = state.doc.lineAt(node.from).number
  const last = state.doc.lineAt(node.to).number
  for (let line = first; line <= last; line++) {
    out.push(pick(line, first, last).range(state.doc.line(line).from))
  }
}

function build(view: EditorView, options: LivePreviewOptions): DecorationSet {
  const { state } = view
  const focused = view.hasFocus
  const out: Range<Decoration>[] = []
  const tree = syntaxTree(state)

  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name
        if (/^ATXHeading[1-6]$/.test(name)) {
          // Inline markup inside the heading is handled as the walk goes on.
          if (touchesLines(state, focused, node.from, node.to)) return
          const heading = node.node
          for (let mark = heading.firstChild; mark; mark = mark.nextSibling) {
            if (mark.name !== 'HeaderMark') continue
            // The opening marks take the space after them; closing marks the space before.
            const opening = mark.from === heading.from
            const start = opening ? mark.from : Math.max(heading.from, mark.from - 1)
            const end = opening ? Math.min(mark.to + 1, heading.to) : mark.to
            if (end > start) out.push(hidden.range(start, end))
          }
          return
        }
        switch (name) {
          case 'Emphasis':
          case 'StrongEmphasis':
          case 'Strikethrough':
          case 'InlineCode': {
            if (name === 'InlineCode') out.push(inlineCode.range(node.from, node.to))
            if (touches(state, focused, node.from, node.to)) return
            const parent = node.node
            for (let mark = parent.firstChild; mark; mark = mark.nextSibling) {
              if (/Mark$/.test(mark.name) && mark.to > mark.from) {
                out.push(hidden.range(mark.from, mark.to))
              }
            }
            return
          }
          case 'Link': {
            const link = node.node
            const marks = link.getChildren('LinkMark')
            const url = link.getChild('URL')
            // Only inline links with text: `[text](url)`. Reference links stay as written.
            if (marks.length < 2 || marks[1].from <= marks[0].to) return
            const href = url ? state.sliceDoc(url.from, url.to) : ''
            out.push(
              Decoration.mark({
                class: 'cm-lp-link',
                attributes: href ? { 'data-href': href, title: `${href} (⌘-click to open)` } : {}
              }).range(marks[0].to, marks[1].from)
            )
            if (touches(state, focused, node.from, node.to)) return false
            out.push(hidden.range(marks[0].from, marks[0].to))
            out.push(hidden.range(marks[1].from, link.to))
            return false
          }
          case 'Image': {
            if (touches(state, focused, node.from, node.to)) return false
            const image = node.node
            const url = image.getChild('URL')
            const marks = image.getChildren('LinkMark')
            if (!url) return false
            const alt = marks.length >= 2 ? state.sliceDoc(marks[0].to, marks[1].from) : ''
            const src = options.resolveImage(state.sliceDoc(url.from, url.to))
            out.push(
              Decoration.replace({ widget: new ImageWidget(src, alt) }).range(node.from, node.to)
            )
            return false
          }
          case 'Blockquote':
            eachLine(state, node, out, () => quoteLine)
            return
          case 'QuoteMark': {
            if (touchesLines(state, focused, node.from, node.to)) return
            const after = state.sliceDoc(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to
            out.push(hidden.range(node.from, after))
            return
          }
          case 'ListMark': {
            const list = node.node.parent?.parent
            if (list?.name !== 'BulletList') return
            // A task item keeps its dash hidden behind the checkbox instead.
            const task = node.node.nextSibling?.name === 'Task'
            if (touches(state, focused, node.from, node.to + 1)) return
            out.push(task ? hidden.range(node.from, node.to + 1) : bullet.range(node.from, node.to))
            return
          }
          case 'TaskMarker': {
            if (touches(state, focused, node.from, node.to)) return
            const checked = state.sliceDoc(node.from + 1, node.from + 2).toLowerCase() === 'x'
            out.push(
              Decoration.replace({ widget: new CheckboxWidget(checked, node.from) }).range(
                node.from,
                node.to
              )
            )
            return
          }
          case 'HorizontalRule':
            if (!touchesLines(state, focused, node.from, node.to)) {
              out.push(rule.range(node.from, node.to))
            }
            return
          case 'FencedCode': {
            eachLine(state, node, out, (line, first, last) =>
              line === first ? codeFirst : line === last ? codeLast : codeLine
            )
            if (touchesLines(state, focused, node.from, node.to)) return false
            // The fence lines stay, faint, so the block keeps its shape.
            const block = node.node
            for (let child = block.firstChild; child; child = child.nextSibling) {
              if (
                (child.name === 'CodeMark' || child.name === 'CodeInfo') &&
                child.to > child.from
              ) {
                out.push(fence.range(child.from, child.to))
              }
            }
            return false
          }
          case 'MdxEsm':
          case 'MdxJsx':
          case 'MdxFlowExpression':
            eachLine(state, node, out, (line, first, last) =>
              first === last
                ? codeOnly
                : line === first
                  ? codeFirst
                  : line === last
                    ? codeLast
                    : codeLine
            )
            return false
          case 'MdxExpression':
            out.push(inlineCode.range(node.from, node.to))
            return false
          case 'HTMLTag':
            if (options.mdx) out.push(inlineCode.range(node.from, node.to))
            return false
          case 'Table':
            eachLine(state, node, out, () => tableLine)
            return false
        }
        return
      }
    })
  }
  return Decoration.set(out, true)
}

export function livePreview(options: LivePreviewOptions): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = build(view, options)
      }

      update(update: ViewUpdate): void {
        if (
          update.docChanged ||
          update.viewportChanged ||
          update.selectionSet ||
          update.focusChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state)
        ) {
          this.decorations = build(update.view, options)
        }
      }
    },
    { decorations: (value) => value.decorations }
  )

  return [
    plugin,
    // ⌘-click follows a link: another file opens as a tab, a URL in the browser.
    EditorView.domEventHandlers({
      mousedown(event) {
        if (!(event.metaKey || event.ctrlKey) || event.button !== 0) return false
        const target = event.target instanceof Element ? event.target.closest('[data-href]') : null
        const href = target?.getAttribute('data-href')
        if (!href) return false
        event.preventDefault()
        options.openLink(href)
        return true
      }
    })
  ]
}
