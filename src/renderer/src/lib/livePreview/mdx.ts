import type { BlockContext, InlineContext, Line, MarkdownConfig } from '@lezer/markdown'

// Just enough MDX for live preview to tell the React parts from the prose.
// At the top level, a block that starts with `import` or `export`, a JSX tag,
// or a `{` runs to the next blank line, as MDX reads them; inside a
// paragraph, `{...}` is an expression (inline JSX tags already parse as
// HTMLTag). These nodes are shown as code colored by the tsx grammar, never
// rendered: the file stays text, and nothing here runs it.

/** Block nodes holding JavaScript or JSX. */
export const MDX_BLOCKS = new Set(['MdxEsm', 'MdxJsx', 'MdxFlowExpression'])

function blockKind(rest: string): string | null {
  if (/^(import|export)\b/.test(rest)) return 'MdxEsm'
  if (/^<($|[A-Za-z>/])/.test(rest)) return 'MdxJsx'
  if (rest.startsWith('{')) return 'MdxFlowExpression'
  return null
}

/** Where the `{` at `start` closes, counting nested braces; -1 if it does not. */
function closingBrace(cx: InlineContext, start: number): number {
  let depth = 0
  for (let pos = start; pos < cx.end; pos++) {
    const char = cx.char(pos)
    if (char === 123 /* { */) depth++
    else if (char === 125 /* } */ && --depth === 0) return pos + 1
  }
  return -1
}

export const Mdx: MarkdownConfig = {
  defineNodes: [
    { name: 'MdxEsm', block: true },
    { name: 'MdxJsx', block: true },
    { name: 'MdxFlowExpression', block: true },
    'MdxExpression'
  ],
  parseBlock: [
    {
      name: 'Mdx',
      before: 'HTMLBlock',
      parse(cx: BlockContext, line: Line) {
        if (cx.parentType().name !== 'Document' || line.indent > 0) return false
        const kind = blockKind(line.text.slice(line.pos))
        if (!kind) return false
        const start = cx.lineStart + line.pos
        while (cx.nextLine() && line.text.trim() !== '') {
          // The block takes every line up to the next blank one.
        }
        cx.addElement(cx.elt(kind, start, cx.prevLineEnd()))
        return true
      }
    }
  ],
  parseInline: [
    {
      name: 'MdxExpression',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 123 /* { */) return -1
        const end = closingBrace(cx, pos)
        return end < 0 ? -1 : cx.addElement(cx.elt('MdxExpression', pos, end))
      }
    }
  ]
}
