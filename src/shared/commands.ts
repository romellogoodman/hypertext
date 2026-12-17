// The single list of app commands. Main builds the menus (and so the
// keyboard shortcuts) from it; the renderer uses it for the command palette,
// the cheat sheet, and the keycap hints. Accelerators use Electron's syntax.

export type CommandId =
  | 'new-untitled'
  | 'new-window'
  | 'open-folder'
  | 'open-folder-new-window'
  | 'open-file'
  | 'save'
  | 'save-as'
  | 'format-document'
  | 'refresh'
  | 'close-tab'
  | 'reopen-closed-tab'
  | 'next-tab'
  | 'previous-tab'
  | 'split-right'
  | 'split-down'
  | 'focus-group-left'
  | 'focus-group-right'
  | 'focus-group-up'
  | 'focus-group-down'
  | 'toggle-preview'
  | 'toggle-live-preview'
  | 'reveal-in-finder'
  | 'copy-path'
  | 'copy-relative-path'
  | 'toggle-sidebar'
  | 'show-explorer'
  | 'reveal-in-sidebar'
  | 'find-in-files'
  | 'quick-open'
  | 'command-palette'
  | 'recent-folders'
  | 'keyboard-shortcuts'
  | 'install-cli'
  | 'set-default-editor'
  | 'open-settings'
  | 'show-changes'
  | 'show-history'
  | 'diff-active-file'
  | 'git-commit'
  | 'git-push'
  | 'git-pull'
  | 'git-fetch'
  | 'switch-branch'
  | 'new-branch'
  | 'undo-commit'
  | 'open-on-github'
  | 'create-pull-request'

export type MenuName = 'file' | 'edit' | 'view' | 'git' | 'go' | 'help'

export interface Command {
  id: CommandId
  label: string
  /** Electron accelerator. Commands without one are menu and palette only. */
  accelerator?: string
  menu: MenuName
  /** Commands in the same menu with different groups get a separator between them. */
  group: number
}

export const COMMANDS: readonly Command[] = [
  { id: 'new-untitled', label: 'New File', accelerator: 'CmdOrCtrl+N', menu: 'file', group: 1 },
  {
    id: 'new-window',
    label: 'New Window',
    accelerator: 'CmdOrCtrl+Shift+N',
    menu: 'file',
    group: 1
  },
  { id: 'open-folder', label: 'Open Folder…', accelerator: 'CmdOrCtrl+O', menu: 'file', group: 1 },
  { id: 'open-folder-new-window', label: 'Open Folder in New Window…', menu: 'file', group: 1 },
  {
    id: 'open-file',
    label: 'Open File…',
    accelerator: 'CmdOrCtrl+Shift+O',
    menu: 'file',
    group: 1
  },
  { id: 'save', label: 'Save', accelerator: 'CmdOrCtrl+S', menu: 'file', group: 1 },
  { id: 'save-as', label: 'Save As…', accelerator: 'Shift+CmdOrCtrl+S', menu: 'file', group: 1 },
  {
    id: 'refresh',
    label: 'Refresh Folder',
    accelerator: 'CmdOrCtrl+Shift+R',
    menu: 'file',
    group: 2
  },
  { id: 'close-tab', label: 'Close Tab', accelerator: 'CmdOrCtrl+W', menu: 'file', group: 3 },
  {
    id: 'reopen-closed-tab',
    label: 'Reopen Closed Tab',
    accelerator: 'CmdOrCtrl+Shift+T',
    menu: 'file',
    group: 3
  },
  { id: 'open-settings', label: 'Settings…', accelerator: 'CmdOrCtrl+,', menu: 'file', group: 5 },
  {
    id: 'reveal-in-finder',
    label: 'Reveal in Finder',
    accelerator: 'Alt+CmdOrCtrl+R',
    menu: 'file',
    group: 4
  },
  { id: 'copy-path', label: 'Copy Path', accelerator: 'Alt+CmdOrCtrl+C', menu: 'file', group: 4 },
  {
    id: 'copy-relative-path',
    label: 'Copy Relative Path',
    accelerator: 'Alt+Shift+CmdOrCtrl+C',
    menu: 'file',
    group: 4
  },
  // Shift+Alt+F is also Monaco's own binding for its Format Document action,
  // which runs the same Prettier provider; the menu item catches the key for
  // files Monaco has no formatter for, so the status bar can say so.
  {
    id: 'format-document',
    label: 'Format Document',
    accelerator: 'Shift+Alt+F',
    menu: 'edit',
    group: 1
  },
  {
    id: 'toggle-sidebar',
    label: 'Toggle Sidebar',
    accelerator: 'CmdOrCtrl+B',
    menu: 'view',
    group: 1
  },
  {
    id: 'show-explorer',
    label: 'Explorer',
    accelerator: 'CmdOrCtrl+Shift+E',
    menu: 'view',
    group: 1
  },
  {
    id: 'reveal-in-sidebar',
    label: 'Reveal Active File in Sidebar',
    accelerator: 'Alt+CmdOrCtrl+E',
    menu: 'view',
    group: 1
  },
  {
    id: 'find-in-files',
    label: 'Search in Files',
    accelerator: 'CmdOrCtrl+Shift+F',
    menu: 'view',
    group: 1
  },
  // Tabs switch with Cmd+Alt+Left/Right like Safari, Chrome, and VS Code on
  // macOS. Focus Group takes Ctrl+Cmd+Arrow because Monaco binds Cmd+Alt+Up
  // and Down to Add Cursor Above/Below and swallows them before the menu.
  { id: 'next-tab', label: 'Next Tab', accelerator: 'CmdOrCtrl+Alt+Right', menu: 'view', group: 2 },
  {
    id: 'previous-tab',
    label: 'Previous Tab',
    accelerator: 'CmdOrCtrl+Alt+Left',
    menu: 'view',
    group: 2
  },
  { id: 'split-right', label: 'Split Right', accelerator: 'CmdOrCtrl+\\', menu: 'view', group: 3 },
  {
    id: 'split-down',
    label: 'Split Down',
    accelerator: 'CmdOrCtrl+Alt+\\',
    menu: 'view',
    group: 3
  },
  {
    id: 'focus-group-left',
    label: 'Focus Group Left',
    accelerator: 'Ctrl+Cmd+Left',
    menu: 'view',
    group: 4
  },
  {
    id: 'focus-group-right',
    label: 'Focus Group Right',
    accelerator: 'Ctrl+Cmd+Right',
    menu: 'view',
    group: 4
  },
  {
    id: 'focus-group-up',
    label: 'Focus Group Up',
    accelerator: 'Ctrl+Cmd+Up',
    menu: 'view',
    group: 4
  },
  {
    id: 'focus-group-down',
    label: 'Focus Group Down',
    accelerator: 'Ctrl+Cmd+Down',
    menu: 'view',
    group: 4
  },
  {
    id: 'toggle-preview',
    label: 'Toggle Preview',
    accelerator: 'CmdOrCtrl+Shift+V',
    menu: 'view',
    group: 5
  },
  {
    id: 'toggle-live-preview',
    label: 'Toggle Live Preview',
    accelerator: 'Alt+CmdOrCtrl+V',
    menu: 'view',
    group: 5
  },
  // Control+Shift+G is VS Code's Source Control key. Like Ctrl+R it is a
  // Control-only accelerator, which macOS never delivers to the menu, so
  // App.tsx also catches it on keydown.
  {
    id: 'show-changes',
    label: 'Changes',
    accelerator: 'Ctrl+Shift+G',
    menu: 'git',
    group: 1
  },
  { id: 'show-history', label: 'History', menu: 'git', group: 1 },
  {
    id: 'diff-active-file',
    label: 'Show Changes for Active File',
    accelerator: 'Alt+CmdOrCtrl+D',
    menu: 'git',
    group: 1
  },
  { id: 'git-commit', label: 'Commit…', menu: 'git', group: 2 },
  { id: 'undo-commit', label: 'Undo Last Commit', menu: 'git', group: 2 },
  { id: 'git-push', label: 'Push', accelerator: 'Alt+CmdOrCtrl+P', menu: 'git', group: 3 },
  { id: 'git-pull', label: 'Pull', accelerator: 'Alt+CmdOrCtrl+L', menu: 'git', group: 3 },
  { id: 'git-fetch', label: 'Fetch', menu: 'git', group: 3 },
  {
    id: 'switch-branch',
    label: 'Switch Branch…',
    accelerator: 'CmdOrCtrl+Shift+B',
    menu: 'git',
    group: 4
  },
  { id: 'new-branch', label: 'New Branch…', menu: 'git', group: 4 },
  {
    id: 'open-on-github',
    label: 'Open on GitHub',
    accelerator: 'Alt+CmdOrCtrl+G',
    menu: 'git',
    group: 5
  },
  { id: 'create-pull-request', label: 'Create Pull Request…', menu: 'git', group: 5 },
  { id: 'quick-open', label: 'Go to File…', accelerator: 'CmdOrCtrl+P', menu: 'go', group: 1 },
  {
    id: 'command-palette',
    label: 'Command Palette…',
    accelerator: 'CmdOrCtrl+Shift+P',
    menu: 'go',
    group: 1
  },
  { id: 'recent-folders', label: 'Recent Folders…', accelerator: 'Ctrl+R', menu: 'go', group: 1 },
  {
    id: 'keyboard-shortcuts',
    label: 'Keyboard Shortcuts',
    accelerator: 'CmdOrCtrl+Shift+/',
    menu: 'help',
    group: 1
  },
  { id: 'install-cli', label: "Install 'hypertext' Command in PATH", menu: 'help', group: 2 },
  { id: 'set-default-editor', label: 'Make hypertext the Default Editor…', menu: 'help', group: 2 }
]
