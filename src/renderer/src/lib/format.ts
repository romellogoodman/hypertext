import * as monaco from 'monaco-editor'
import type { FormatOutcome, FormatRequest } from '@shared/types'
import { basename } from './paths'

// Format Document, backed by the Prettier in main (`src/main/format.ts`).
// Registered as a Monaco document formatting provider, so Shift+Alt+F, the
// right-click menu, and the palette's Format Document all reach it, and
// Monaco turns the whole-file result into minimal edits that keep the
// cursor and undo stack sane. These are the Monaco language ids Prettier
// ships a parser for; `lib/monaco.ts` switches off Monaco's own JSON, CSS,
// HTML, and TypeScript formatters so this one is the only one.
const FORMATTABLE = new Set([
  'javascript',
  'typescript',
  'jsx',
  'tsx',
  'json',
  'jsonc',
  'css',
  'scss',
  'less',
  'html',
  'vue',
  'markdown',
  'mdx',
  'yaml',
  'graphql'
])

export function canFormat(model: monaco.editor.ITextModel): boolean {
  return FORMATTABLE.has(model.getLanguageId())
}

let report: (message: string) => void = () => {}

/** Where the provider sends the messages Monaco's action would otherwise swallow (skips and syntax errors). */
export function setFormatReporter(callback: (message: string) => void): () => void {
  report = callback
  return () => {
    report = () => {}
  }
}

/** Ask main for the formatted text. Rejects with Prettier's first error line on a syntax error. */
export async function requestFormat(
  model: monaco.editor.ITextModel,
  options: { tabSize: number; insertSpaces: boolean }
): Promise<FormatOutcome> {
  const file = model.uri.scheme === 'file'
  const request: FormatRequest = {
    path: file ? model.uri.fsPath : null,
    name: file ? basename(model.uri.fsPath) : untitledName(model),
    text: model.getValue(),
    tabSize: options.tabSize,
    insertSpaces: options.insertSpaces
  }
  try {
    return await window.api.formatText(request)
  } catch (error) {
    throw new Error(ipcErrorMessage(error), { cause: error })
  }
}

/** A file name whose extension tells Prettier the parser, for a buffer with no path. */
function untitledName(model: monaco.editor.ITextModel): string {
  const id = model.getLanguageId()
  const language = monaco.languages.getLanguages().find((candidate) => candidate.id === id)
  return `untitled${language?.extensions?.[0] ?? ''}`
}

export function skipMessage(
  model: monaco.editor.ITextModel,
  reason: 'ignored' | 'unsupported'
): string {
  const name = model.uri.scheme === 'file' ? basename(model.uri.fsPath) : 'this file'
  return reason === 'ignored'
    ? `${name} is left alone by .prettierignore`
    : `No formatter for ${name}`
}

/** Errors from main arrive wrapped ("Error invoking remote method 'format-text': Error: ..."). */
function ipcErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

monaco.languages.registerDocumentFormattingEditProvider([...FORMATTABLE], {
  displayName: 'Prettier',
  async provideDocumentFormattingEdits(model, options) {
    try {
      const outcome = await requestFormat(model, options)
      if ('skipped' in outcome) {
        report(skipMessage(model, outcome.skipped))
        return []
      }
      if (outcome.formatted === model.getValue()) return []
      return [{ range: model.getFullModelRange(), text: outcome.formatted }]
    } catch (error) {
      // Throwing here would surface as an unhandled error; the status bar is
      // where a syntax error belongs.
      report(`Format failed: ${error instanceof Error ? error.message : String(error)}`)
      return []
    }
  }
})
