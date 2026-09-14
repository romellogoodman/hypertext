// Argument parsing for the `hypertext` command. Pure, so the CLI script and
// tests can use it without Electron. What the command does with the result
// is in src/main/cli.ts (the script) and src/main/cliServer.ts (the app).

export interface CliArgs {
  /** Positional arguments in order, still relative and possibly `file:line:col`. */
  paths: string[]
  wait: boolean
  reveal: boolean
  /** Always split `file:line:col`, even when a file with that literal name exists. */
  goto: boolean
  /** `-`: read standard input into an untitled buffer. */
  stdin: boolean
  help: boolean
  version: boolean
  install: boolean
  uninstall: boolean
  /** Make the app the default editor for the kinds of file it edits. */
  setDefault: boolean
  /** Development only: the project root to launch with `electron <dir>`. */
  appDir: string | null
  error: string | null
}

export const CLI_USAGE = `Usage: hypertext [options] [paths...]

Open folders and files in hypertext. With no arguments, brings the window forward.

  hypertext .                     open the current folder
  hypertext src/index.ts:42:7     open a file at a line and column
  hypertext notes.md              a file that does not exist yet is created on save
  echo text | hypertext -         read standard input into an untitled buffer

Options:
  -w, --wait       keep the terminal waiting until the opened tabs are closed
                   (use as EDITOR: git config core.editor "hypertext --wait")
  -r, --reveal     select the opened file in the sidebar
  -g, --goto       treat every path as file:line[:column]
  --install        put the hypertext command on your PATH
  --uninstall      remove it again
  --default        make hypertext the default editor for the kinds of file it edits
  -v, --version    print the version
  -h, --help       show this help
`

export function parseCliArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = {
    paths: [],
    wait: false,
    reveal: false,
    goto: false,
    stdin: false,
    help: false,
    version: false,
    install: false,
    uninstall: false,
    setDefault: false,
    appDir: null,
    error: null
  }
  let positionalOnly = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (positionalOnly || !arg.startsWith('-') || arg === '-') {
      if (arg === '-' && !positionalOnly) args.stdin = true
      else args.paths.push(arg)
      continue
    }
    switch (arg) {
      case '--':
        positionalOnly = true
        break
      case '-w':
      case '--wait':
        args.wait = true
        break
      case '-r':
      case '--reveal':
        args.reveal = true
        break
      case '-g':
      case '--goto':
        args.goto = true
        break
      case '-h':
      case '--help':
        args.help = true
        break
      case '-v':
      case '--version':
        args.version = true
        break
      case '--install':
        args.install = true
        break
      case '--uninstall':
        args.uninstall = true
        break
      case '--default':
        args.setDefault = true
        break
      case '--app-dir':
        args.appDir = argv[++i] ?? null
        if (!args.appDir) args.error = '--app-dir needs a directory'
        break
      default:
        if (arg.startsWith('--app-dir=')) args.appDir = arg.slice('--app-dir='.length)
        else args.error = `Unknown option: ${arg}`
    }
  }
  return args
}

export interface PathTarget {
  path: string
  line?: number
  column?: number
}

/**
 * Split a trailing `:line` or `:line:column` off a path. Only digits count,
 * so `C:\\dir` and `file.txt` stay whole; `a.ts:12:3` becomes line 12,
 * column 3.
 */
export function splitLineColumn(arg: string): PathTarget {
  const match = /^(.*?):(\d+)(?::(\d+))?$/.exec(arg)
  if (!match || match[1] === '') return { path: arg }
  const target: PathTarget = { path: match[1], line: Number(match[2]) }
  if (match[3] !== undefined) target.column = Number(match[3])
  return target
}
