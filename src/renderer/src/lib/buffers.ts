import * as monaco from 'monaco-editor'

// One Monaco text model per opened file, keyed by absolute path. Models keep
// their own undo stack and content, so switching files never loses edits.
// "Dirty" is tracked by comparing the model's alternative version id against
// the id recorded at the last load or save. That makes undoing back to the
// saved state count as clean, and it is O(1) per keystroke.

type Listener = () => void

export class BufferStore {
  private savedVersions = new Map<string, number>()
  /** Text as last loaded from or written to disk, to recognize our own saves. */
  private savedText = new Map<string, string>()
  /** Paths whose file changed (or vanished) on disk while the buffer was dirty. */
  private conflicts = new Set<string>()
  private subscriptions = new Map<string, monaco.IDisposable>()
  private listeners = new Set<Listener>()

  get(path: string): monaco.editor.ITextModel | null {
    return monaco.editor.getModel(monaco.Uri.file(path))
  }

  /** Create a model for `path` with `content`, or return the existing one. */
  open(path: string, content: string): monaco.editor.ITextModel {
    const existing = this.get(path)
    if (existing) return existing
    const model = monaco.editor.createModel(content, undefined, monaco.Uri.file(path))
    this.savedVersions.set(path, model.getAlternativeVersionId())
    this.savedText.set(path, content)
    this.subscriptions.set(
      path,
      model.onDidChangeContent(() => this.emit())
    )
    return model
  }

  isDirty(path: string): boolean {
    const model = this.get(path)
    return model !== null && this.savedVersions.get(path) !== model.getAlternativeVersionId()
  }

  dirtyPaths(): string[] {
    return [...this.savedVersions.keys()].filter((path) => this.isDirty(path))
  }

  markSaved(path: string): void {
    const model = this.get(path)
    if (model) {
      this.savedVersions.set(path, model.getAlternativeVersionId())
      this.savedText.set(path, model.getValue())
    }
    this.conflicts.delete(path)
    this.emit()
  }

  /** What the file held the last time we read or wrote it. */
  savedTextOf(path: string): string | undefined {
    return this.savedText.get(path)
  }

  /**
   * Replace the buffer with `content` from disk as a single undoable edit, so
   * cursor, scroll and history survive. Leaves the buffer clean.
   */
  replaceFromDisk(path: string, content: string): void {
    const model = this.get(path)
    if (!model) return
    if (model.getValue() !== content) {
      model.pushEditOperations(
        [],
        [{ range: model.getFullModelRange(), text: content }],
        () => null
      )
    }
    this.savedVersions.set(path, model.getAlternativeVersionId())
    this.savedText.set(path, content)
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
    this.savedText.delete(path)
    this.conflicts.delete(path)
    this.get(path)?.dispose()
    this.emit()
  }

  disposeAll(): void {
    for (const subscription of this.subscriptions.values()) subscription.dispose()
    for (const path of this.savedVersions.keys()) this.get(path)?.dispose()
    this.subscriptions.clear()
    this.savedVersions.clear()
    this.savedText.clear()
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
