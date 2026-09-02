import * as monaco from 'monaco-editor'
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import jsonWorker from 'monaco-editor/languages/features/json/json.worker.js?worker'
import cssWorker from 'monaco-editor/languages/features/css/css.worker.js?worker'
import htmlWorker from 'monaco-editor/languages/features/html/html.worker.js?worker'
import tsWorker from 'monaco-editor/languages/features/typescript/ts.worker.js?worker'
import { createHighlighter, bundledThemesInfo, type BundledLanguage, type Highlighter } from 'shiki'
import { shikiToMonaco } from '@shikijs/monaco'

// Monaco runs language services in web workers. Vite bundles each `?worker`
// import into its own file, and Monaco asks for one by label. The specifiers
// go through monaco-editor's package "exports" map, which rewrites
// `monaco-editor/<x>.js` to `monaco-editor/esm/vs/<x>.js`.
self.MonacoEnvironment = {
  getWorker(_workerId: string, label: string): Worker {
    switch (label) {
      case 'json':
        return new jsonWorker()
      case 'css':
      case 'scss':
      case 'less':
        return new cssWorker()
      case 'html':
      case 'handlebars':
      case 'razor':
        return new htmlWorker()
      case 'typescript':
      case 'javascript':
        return new tsWorker()
      default:
        return new editorWorker()
    }
  }
}

// Grammars loaded at startup. Shiki tokenizes with real TextMate grammars, so
// this list decides which file types get VS Code quality highlighting. Any
// language Monaco knows but this list omits falls back to Monaco's own
// simpler tokenizer; anything neither knows is plain text.
const SHIKI_LANGUAGES: BundledLanguage[] = [
  'javascript',
  'typescript',
  'jsx',
  'tsx',
  'json',
  'jsonc',
  'html',
  'css',
  'scss',
  'less',
  'markdown',
  'mdx',
  'python',
  'rust',
  'go',
  'yaml',
  'toml',
  'shellscript',
  'sql',
  'java',
  'c',
  'cpp',
  'csharp',
  'ruby',
  'php',
  'xml',
  'dockerfile',
  'ini',
  'swift',
  'kotlin',
  'lua',
  'graphql',
  'vue',
  'svelte'
]

// Languages Monaco does not ship but Shiki has grammars for. Registering them
// here gives them an id, file associations, and basic bracket behavior.
const cLike: monaco.languages.LanguageConfiguration = {
  comments: { lineComment: '//', blockComment: ['/*', '*/'] },
  brackets: [
    ['{', '}'],
    ['[', ']'],
    ['(', ')']
  ],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: "'", close: "'", notIn: ['string', 'comment'] },
    { open: '"', close: '"', notIn: ['string'] },
    { open: '`', close: '`', notIn: ['string', 'comment'] }
  ],
  surroundingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: "'", close: "'" },
    { open: '"', close: '"' },
    { open: '`', close: '`' }
  ]
}

const hashComments: monaco.languages.LanguageConfiguration = {
  ...cLike,
  comments: { lineComment: '#' }
}

const markupLike: monaco.languages.LanguageConfiguration = {
  comments: { blockComment: ['<!--', '-->'] },
  brackets: [
    ['<', '>'],
    ['{', '}'],
    ['[', ']'],
    ['(', ')']
  ],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '"', close: '"' },
    { open: "'", close: "'" }
  ]
}

const EXTRA_LANGUAGES: Array<{
  language: monaco.languages.ILanguageExtensionPoint
  configuration: monaco.languages.LanguageConfiguration
}> = [
  { language: { id: 'tsx', extensions: ['.tsx'], aliases: ['TSX'] }, configuration: cLike },
  { language: { id: 'jsx', extensions: ['.jsx'], aliases: ['JSX'] }, configuration: cLike },
  {
    language: {
      id: 'jsonc',
      extensions: ['.jsonc'],
      filenames: ['tsconfig.json', 'jsconfig.json', 'settings.json', '.eslintrc', '.babelrc'],
      aliases: ['JSON with Comments']
    },
    configuration: cLike
  },
  {
    language: { id: 'toml', extensions: ['.toml'], filenames: ['Cargo.lock'], aliases: ['TOML'] },
    configuration: hashComments
  },
  { language: { id: 'vue', extensions: ['.vue'], aliases: ['Vue'] }, configuration: markupLike },
  {
    language: { id: 'svelte', extensions: ['.svelte'], aliases: ['Svelte'] },
    configuration: markupLike
  }
]

export interface ThemeInfo {
  id: string
  name: string
  type: 'light' | 'dark'
}

export interface EditorRuntime {
  highlighter: Highlighter
  themes: ThemeInfo[]
}

let runtime: Promise<EditorRuntime> | null = null

/**
 * One-time editor setup: register extra languages, load every bundled theme
 * plus the grammars above into Shiki, and hand Shiki's tokenizer and themes to
 * Monaco. Safe to call repeatedly; the work happens once.
 */
export function loadEditorRuntime(): Promise<EditorRuntime> {
  if (!runtime) {
    runtime = (async () => {
      for (const { language, configuration } of EXTRA_LANGUAGES) {
        monaco.languages.register(language)
        monaco.languages.setLanguageConfiguration(language.id, configuration)
      }

      // Without a project to resolve imports against, semantic checks would
      // paint every import red. Syntax errors are still reported.
      for (const defaults of [
        monaco.typescript.typescriptDefaults,
        monaco.typescript.javascriptDefaults
      ]) {
        defaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false })
      }

      const highlighter = await createHighlighter({
        themes: bundledThemesInfo.map((theme) => theme.id),
        langs: SHIKI_LANGUAGES
      })
      shikiToMonaco(highlighter, monaco)

      const themes: ThemeInfo[] = bundledThemesInfo.map((theme) => ({
        id: theme.id,
        name: theme.displayName,
        type: theme.type
      }))
      return { highlighter, themes }
    })()
  }
  return runtime
}

/** Human name for a Monaco language id, e.g. "typescript" becomes "TypeScript". */
export function languageDisplayName(id: string): string {
  const language = monaco.languages.getLanguages().find((candidate) => candidate.id === id)
  return language?.aliases?.[0] ?? id
}
