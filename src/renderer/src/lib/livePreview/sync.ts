import { Annotation, Transaction, type Extension, type Text } from '@codemirror/state'
import { EditorView, ViewPlugin, keymap, type ViewUpdate } from '@codemirror/view'
import * as monaco from 'monaco-editor'

// The Monaco model stays the one source of truth for a file's text. Dirty
// tracking, save, hot exit, disk reloads, and other groups showing the same
// file all read and write the model, so a live preview tab is only another
// view of it: CodeMirror edits go into the model, and model edits made
// anywhere else come back into CodeMirror. Undo belongs to the model too,
// so a change made here can be undone in a Monaco tab and the other way round.

/** Marks a CodeMirror transaction that came from the model, so it is not sent back. */
const fromModel = Annotation.define<boolean>()

/** Typing within this long of the last edit joins the same undo step. */
const UNDO_GROUP_MS = 500

/** A Monaco line and column as a CodeMirror offset, in a document both agree on. */
function offsetOf(doc: Text, line: number, column: number): number {
  const target = doc.line(Math.min(line, doc.lines))
  return Math.min(target.from + column - 1, target.to)
}

/** A CodeMirror offset as a Monaco position. Line breaks count as one character in both. */
function positionOf(doc: Text, offset: number): monaco.IPosition {
  const line = doc.lineAt(offset)
  return { lineNumber: line.number, column: offset - line.from + 1 }
}

export function modelSync(model: monaco.editor.ITextModel): Extension {
  let pushing = false

  const plugin = ViewPlugin.fromClass(
    class {
      private readonly subscription: monaco.IDisposable
      private lastEdit = 0
      private lastEvent = ''

      constructor(view: EditorView) {
        this.subscription = model.onDidChangeContent((event) => {
          if (pushing) return
          // Every change in one event is relative to the text before the
          // event, which is what CodeMirror's changes are relative to too.
          const doc = view.state.doc
          const changes = event.changes.map((change) => ({
            from: offsetOf(doc, change.range.startLineNumber, change.range.startColumn),
            to: offsetOf(doc, change.range.endLineNumber, change.range.endColumn),
            insert: change.text
          }))
          view.dispatch({
            changes,
            annotations: [fromModel.of(true), Transaction.addToHistory.of(false)]
          })
        })
      }

      update(update: ViewUpdate): void {
        for (const transaction of update.transactions) {
          if (!transaction.docChanged || transaction.annotation(fromModel)) continue
          const doc = transaction.startState.doc
          const edits: monaco.editor.IIdentifiedSingleEditOperation[] = []
          transaction.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
            edits.push({
              range: monaco.Range.fromPositions(positionOf(doc, fromA), positionOf(doc, toA)),
              text: inserted.toString()
            })
          })
          // A pause, or a different kind of edit (typing after deleting, a
          // paste), starts a new undo step, as it would in Monaco.
          const now = Date.now()
          const event = transaction.annotation(Transaction.userEvent) ?? ''
          if (now - this.lastEdit > UNDO_GROUP_MS || event !== this.lastEvent) {
            model.pushStackElement()
          }
          this.lastEdit = now
          this.lastEvent = event
          pushing = true
          try {
            model.pushEditOperations(null, edits, () => null)
          } finally {
            pushing = false
          }
        }
      }

      destroy(): void {
        this.subscription.dispose()
      }
    }
  )

  const undo = (): boolean => {
    model.pushStackElement()
    void model.undo()
    return true
  }
  const redo = (): boolean => {
    void model.redo()
    return true
  }

  return [
    plugin,
    keymap.of([
      { key: 'Mod-z', run: undo, preventDefault: true },
      { key: 'Mod-Shift-z', run: redo, preventDefault: true },
      { key: 'Mod-y', run: redo, preventDefault: true }
    ]),
    // Edit > Undo and Redo are menu roles, which arrive as input events.
    EditorView.domEventHandlers({
      beforeinput(event) {
        if (event.inputType === 'historyUndo') return (event.preventDefault(), undo())
        if (event.inputType === 'historyRedo') return (event.preventDefault(), redo())
        return false
      }
    })
  ]
}
