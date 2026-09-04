import path from 'path'
import * as prettier from 'prettier'
import type { FormatOutcome, FormatRequest } from '../shared/types'
import { getRoot } from './fs'

// Format Document and format on save. Prettier ships inside the app and runs
// here, in main, because config resolution walks the disk: `.prettierrc` in
// any of its forms, `.editorconfig`, and the open folder's `.prettierignore`
// all apply. The editor's own indentation is the fallback when a project has
// no config. Says which when Prettier has no parser for the file or the file
// is ignored, so the renderer can tell you instead of doing nothing.
export async function formatText(request: FormatRequest): Promise<FormatOutcome> {
  const root = getRoot()
  const file = request.path ?? path.join(root ?? process.cwd(), request.name)
  const info = await prettier.getFileInfo(file, {
    ignorePath: root ? [path.join(root, '.prettierignore')] : [],
    resolveConfig: false
  })
  if (info.ignored) return { skipped: 'ignored' }
  // Re-read config every time: a `.prettierrc` edited while the app runs
  // should apply to the next format, and the search is a few stats.
  const config = await prettier.resolveConfig(file, { editorconfig: true, useCache: false })
  if (!info.inferredParser && !config?.parser) return { skipped: 'unsupported' }
  try {
    const formatted = await prettier.format(request.text, {
      tabWidth: request.tabSize,
      useTabs: !request.insertSpaces,
      ...config,
      filepath: file
    })
    return { formatted }
  } catch (error) {
    // Prettier's syntax errors carry a code frame after the first line; the
    // status bar only has room for the line.
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(message.split('\n')[0])
  }
}
