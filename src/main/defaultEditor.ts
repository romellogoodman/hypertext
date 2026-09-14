import { execFile } from 'child_process'
import { existsSync } from 'fs'

// Making hypertext the default editor: Launch Services assigns a handler per
// content type, and Electron has no API for that, so a small JXA script
// (run by osascript) asks NSWorkspace on the app's behalf. Used by the Help
// menu (Make hypertext the Default Editor…) and by `hypertext --default`.
// No Electron imports: this also runs under ELECTRON_RUN_AS_NODE.

/**
 * Every extension the editor highlights, plus plain text. Keep in step with
 * SHIKI_LANGUAGES in src/renderer/src/lib/monaco.ts. HTML stays with the
 * browser on purpose, and files with no extension are left alone: claiming
 * the generic data type would take every file macOS cannot identify.
 */
export const DEFAULT_EDITOR_EXTENSIONS = [
  'txt',
  'md',
  'markdown',
  'mdx',
  'json',
  'jsonc',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'css',
  'scss',
  'less',
  'py',
  'rs',
  'go',
  'yaml',
  'yml',
  'toml',
  'sh',
  'zsh',
  'bash',
  'sql',
  'java',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'rb',
  'php',
  'xml',
  'ini',
  'cfg',
  'conf',
  'swift',
  'kt',
  'lua',
  'graphql',
  'gql',
  'vue',
  'svelte',
  'env',
  'gitignore',
  'editorconfig',
  'prettierrc'
]

/** Parent types, so source files with no default of their own also come here. */
export const DEFAULT_EDITOR_TYPES = ['public.plain-text', 'public.source-code', 'public.script']

export interface DefaultEditorType {
  /** The uniform type identifier Launch Services keys on. */
  id: string
  /** How to show it: `.md`, or the type identifier for a parent type. */
  labels: string[]
  /** Bundle identifier of the current handler, or null when nothing is set. */
  handler: string | null
  /** True when the handler is this app. */
  ours: boolean
}

// JXA, run by osascript. argv: mode (check | set), the app bundle, and a JSON
// list of types and extensions. Prints one JSON array. The modern
// NSWorkspace call is asynchronous with no usable completion from JXA, so the
// script spins the run loop and reads the handlers back until they agree or
// a few seconds pass; whatever still disagrees is reported as not ours.
const SCRIPT = `
function run(argv) {
  ObjC.import('AppKit')
  const mode = argv[0]
  const bundlePath = argv[1]
  const spec = JSON.parse(argv[2])
  const ws = $.NSWorkspace.sharedWorkspace
  const UTType = $.NSClassFromString('UTType')
  const bundleId = $.NSBundle.bundleWithPath(bundlePath).bundleIdentifier.js
  const byId = {}
  const targets = []
  function add(label, type) {
    if (type.isNil()) return
    const id = type.identifier.js
    if (byId[id]) { byId[id].labels.push(label); return }
    byId[id] = { id: id, labels: [label], type: type }
    targets.push(byId[id])
  }
  for (const id of spec.types) add(id, UTType.typeWithIdentifier(id))
  for (const ext of spec.extensions) add('.' + ext, UTType.typeWithFilenameExtension(ext))
  function handlerOf(target) {
    const url = ws.URLForApplicationToOpenContentType(target.type)
    if (url.isNil()) return null
    const bundle = $.NSBundle.bundleWithURL(url)
    if (!bundle.isNil() && !bundle.bundleIdentifier.isNil()) return bundle.bundleIdentifier.js
    return url.path.js
  }
  const ours = (target) => handlerOf(target) === bundleId
  if (mode === 'set') {
    const appUrl = $.NSURL.fileURLWithPath(bundlePath)
    for (const target of targets) {
      if (!ours(target)) ws.setDefaultApplicationAtURLToOpenContentTypeCompletionHandler(appUrl, target.type, null)
    }
    const deadline = Date.now() + 4000
    while (Date.now() < deadline && targets.some((target) => !ours(target))) {
      $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.1))
    }
  }
  return JSON.stringify(targets.map((target) => ({
    id: target.id, labels: target.labels, handler: handlerOf(target), ours: ours(target)
  })))
}
`

/** Ask Launch Services which types open in this app; with `set`, claim the rest first. */
export function defaultEditor(
  appBundle: string,
  mode: 'check' | 'set'
): Promise<DefaultEditorType[]> {
  if (process.platform !== 'darwin') {
    return Promise.reject(new Error('Setting the default editor only knows macOS for now'))
  }
  if (!existsSync(appBundle)) {
    return Promise.reject(
      new Error(`No app at ${appBundle}. Build and install it first (npm run install:mac).`)
    )
  }
  const spec = JSON.stringify({
    types: DEFAULT_EDITOR_TYPES,
    extensions: DEFAULT_EDITOR_EXTENSIONS
  })
  return new Promise((resolve, reject) => {
    execFile(
      'osascript',
      ['-l', 'JavaScript', '-e', SCRIPT, mode, appBundle, spec],
      { timeout: 15_000 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || error.message))
          return
        }
        try {
          resolve(JSON.parse(stdout) as DefaultEditorType[])
        } catch {
          reject(new Error(`Launch Services answered with ${stdout.trim() || 'nothing'}`))
        }
      }
    )
  })
}

/** The extensions (and parent types) in a report, for dialogs and the terminal. */
export function describeTypes(types: DefaultEditorType[]): string {
  return types.flatMap((type) => type.labels).join(' ')
}

/** One line on where things stand, for the status bar and the terminal. */
export function summarizeDefaultEditor(types: DefaultEditorType[]): string {
  const elsewhere = types.filter((type) => !type.ours)
  if (elsewhere.length === 0) {
    return `hypertext is the default editor for all ${types.length} kinds of file it edits`
  }
  const claimed = types.length - elsewhere.length
  return `hypertext is the default editor for ${claimed} of ${types.length} kinds of file. Still elsewhere: ${describeTypes(elsewhere)}`
}
