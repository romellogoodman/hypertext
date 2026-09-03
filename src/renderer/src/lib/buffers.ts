import * as monaco from 'monaco-editor'
import { isUntitled } from './paths'

// One Monaco text model per opened file, keyed by absolute path. Models keep
// their own undo stack and content, so switching files never loses edits.
// "Dirty" is tracked by comparing the model's alternative version id against
// the id recorded at the last load or save. That makes undoing back to the
// saved state count as clean, and it is O(1) per keystroke.

type Listener = () => void

export interface Indentation {
  tabSize: number
  insertSpaces: boolean
  detect: boolean
}

/** Untitled buffers are `untitled:Name`; everything else is a file path. */
function uriFor(path: string): monaco.Uri {
  return isUntitled(path) ? monaco.Uri.parse(path) : monaco.Uri.file(path)
}

export class BufferStore {
  private savedVersions = new Map<string, number>()
  /** Hash of the text as last loaded from or written to disk, to recognize our own saves. */
  private savedHash = new Map<string, number>()
  /** Paths whose file changed (or vanished) on disk while the buffer was dirty. */
  private conflicts = new Set<string>()
  private subscriptions = new Map<string, monaco.IDisposable>()
  private listeners = new Set<Listener>()

  get(path: string): monaco.editor.ITextModel | null {
    return monaco.editor.getModel(uriFor(path))
  }

  /** Create a model for `path` with `content`, or return the existing one. */
  open(path: string, content: string, indent?: Indentation): monaco.editor.ITextModel {
    const existing = this.get(path)
    if (existing) return existing
    const model = monaco.editor.createModel(content, undefined, uriFor(path))
    if (indent) {
      model.updateOptions({ tabSize: indent.tabSize, insertSpaces: indent.insertSpaces })
      if (indent.detect) model.detectIndentation(indent.insertSpaces, indent.tabSize)
    }
    this.savedVersions.set(path, model.getAlternativeVersionId())
    this.savedHash.set(path, hashText(content))
    this.subscriptions.set(
      path,
      model.onDidChangeContent(() => this.emit())
    )
    return model
  }

  /**
   * Bring an unsaved buffer back from a backup. `base` is what the disk
   * holds ('' for untitled) and `content` the unsaved text, so the buffer
   * comes back dirty with the disk version as its saved state.
   */
  restore(
    path: string,
    content: string,
    base: string,
    indent?: Indentation
  ): monaco.editor.ITextModel {
    const model = this.open(path, base, indent)
    const current = model.getValue()
    if (current !== content) applyMinimalEdit(model, current, content)
    return model
  }

  isDirty(path: string): boolean {
    const model = this.get(path)
    return model !== null && this.savedVersions.get(path) !== model.getAlternativeVersionId()
  }

  dirtyPaths(): string[] {
    return [...this.savedVersions.keys()].filter((path) => this.isDirty(path))
  }

  /** Record a save. Pass the text that was written to avoid rebuilding it. */
  markSaved(path: string, text?: string): void {
    const model = this.get(path)
    if (model) {
      this.savedVersions.set(path, model.getAlternativeVersionId())
      this.savedHash.set(path, hashText(text ?? model.getValue()))
    }
    this.conflicts.delete(path)
    this.emit()
  }

  /** True when `content` is what we last read or wrote for `path` (our own save). */
  matchesSaved(path: string, content: string): boolean {
    return this.savedHash.get(path) === hashText(content)
  }

  /**
   * Replace the buffer with `content` from disk as one undoable edit covering
   * only the changed span, so cursor, scroll, history, and the tokens of
   * untouched lines survive. Leaves the buffer clean.
   */
  replaceFromDisk(path: string, content: string): void {
    const model = this.get(path)
    if (!model) return
    applyMinimalEdit(model, model.getValue(), content)
    this.savedVersions.set(path, model.getAlternativeVersionId())
    this.savedHash.set(path, hashText(content))
    this.conflicts.delete(path)
    this.emit()
  }

  markConflict(path: string): void {
    this.conflicts.add(path)
    this.emit()
  }

  hasConflict(path: string): boolean {
    return this.conflicts.has(path)
  }

  /** Drop the model for `path`. The next open reads the file from disk again. */
  close(path: string): void {
    this.subscriptions.get(path)?.dispose()
    this.subscriptions.delete(path)
    this.savedVersions.delete(path)
    this.savedHash.delete(path)
    this.conflicts.delete(path)
    this.get(path)?.dispose()
    this.emit()
  }

  disposeAll(): void {
    for (const subscription of this.subscriptions.values()) subscription.dispose()
    for (const path of this.savedVersions.keys()) this.get(path)?.dispose()
    this.subscriptions.clear()
    this.savedVersions.clear()
    this.savedHash.clear()
    this.conflicts.clear()
    this.emit()
  }

  // The two members below are arrow functions so they can be handed straight
  // to React's useSyncExternalStore without binding.

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Stable string snapshot of the dirty set, newline separated and sorted. */
  dirtyKey = (): string => this.dirtyPaths().sort().join('\n')

  /** Stable string snapshot of the conflict set. */
  conflictKey = (): string => [...this.conflicts].sort().join('\n')

  private emit(): void {
    for (const listener of this.listeners) listener()
  }
}

/** FNV-1a over UTF-16 code units. Cheap enough to run once per load or save. */
export function hashText(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * Push one edit that turns `oldText` into `newText`, spanning only the
 * region between the common prefix and suffix. A full-range replacement
 * would make Monaco serialize both texts into the undo stack and re-tokenize
 * every line; this keeps the untouched lines' tokens, folds, and brackets.
 */
export function applyMinimalEdit(
  model: monaco.editor.ITextModel,
  oldText: string,
  newText: string
): void {
  if (oldText === newText) return
  let prefix = 0
  const max = Math.min(oldText.length, newText.length)
  while (prefix < max && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) prefix++
  let suffix = 0
  while (
    suffix < max - prefix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) ===
      newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix++
  }
  const start = model.getPositionAt(prefix)
  const end = model.getPositionAt(oldText.length - suffix)
  const range = new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column)
  model.pushEditOperations(
    [],
    [{ range, text: newText.slice(prefix, newText.length - suffix) }],
    () => null
  )
}
