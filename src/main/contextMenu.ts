import { BrowserWindow, Menu, clipboard, shell, type MenuItemConstructorOptions } from 'electron'
import { spawn } from 'child_process'
import path from 'path'
import type {
  ChangeAction,
  ChangeTarget,
  CommitAction,
  CommitTarget,
  ContextAction,
  ContextTarget,
  IndentAction,
  TabAction,
  TabTarget
} from '../shared/types'
import { getRoot } from './fs'

// Native right-click menu for the file tree. Items main can finish on its
// own (reveal, terminal, copy) run here; the rest go back to the renderer as
// a ContextAction because they need the tree (inline inputs) or open tabs.
export function showContextMenu(win: BrowserWindow, target: ContextTarget): void {
  const send = (action: ContextAction['action'], actionPath: string): void =>
    win.webContents.send('context-action', { action, path: actionPath } satisfies ContextAction)
  const directory = target.isDirectory ? target.path : path.dirname(target.path)
  const root = getRoot()
  const isMac = process.platform === 'darwin'
  const shortcut = (
    accelerator: string
  ): Pick<MenuItemConstructorOptions, 'accelerator' | 'registerAccelerator'> => ({
    accelerator,
    registerAccelerator: false
  })

  const template: MenuItemConstructorOptions[] = []
  if (target.isDirectory) {
    template.push(
      { label: 'New File…', click: () => send('new-file', target.path) },
      { label: 'New Folder…', click: () => send('new-folder', target.path) }
    )
  }
  template.push(
    {
      label: isMac ? 'Reveal in Finder' : 'Reveal in File Manager',
      ...shortcut('Alt+CmdOrCtrl+R'),
      click: () => shell.showItemInFolder(target.path)
    },
    ...(isMac
      ? [
          {
            label: 'Open in Terminal',
            click: (): void => {
              spawn('open', ['-a', 'Terminal', directory], {
                detached: true,
                stdio: 'ignore'
              }).unref()
            }
          }
        ]
      : []),
    { type: 'separator' },
    {
      label: 'Find in Folder…',
      ...shortcut('Alt+Shift+F'),
      click: () => send('find-in-folder', directory)
    },
    { type: 'separator' },
    {
      label: 'Copy Path',
      ...shortcut('Alt+CmdOrCtrl+C'),
      click: () => clipboard.writeText(target.path)
    },
    {
      label: 'Copy Relative Path',
      ...shortcut('Alt+Shift+CmdOrCtrl+C'),
      click: () => clipboard.writeText(root ? path.relative(root, target.path) || '.' : target.path)
    }
  )
  if (!target.isRoot) {
    template.push(
      { type: 'separator' },
      { label: 'Rename…', click: () => send('rename', target.path) },
      {
        label: 'Delete',
        ...shortcut('CmdOrCtrl+Backspace'),
        click: () => send('delete', target.path)
      }
    )
  }
  Menu.buildFromTemplate(template).popup({ window: win })
}

/** Right-click on a tab. Closing variants go back to the renderer, which owns the groups. */
export function showTabMenu(win: BrowserWindow, target: TabTarget): void {
  const send = (action: TabAction['action']): void =>
    win.webContents.send('tab-action', {
      action,
      path: target.path,
      groupId: target.groupId
    } satisfies TabAction)
  const isFile = !target.path.startsWith('untitled:')
  const root = getRoot()
  const template: MenuItemConstructorOptions[] = [
    { label: 'Close', click: () => send('close') },
    { label: 'Close Others', click: () => send('close-others') },
    { label: 'Close to the Right', click: () => send('close-right') },
    { label: 'Close All', click: () => send('close-all') }
  ]
  if (isFile) {
    template.push(
      { type: 'separator' },
      {
        label: process.platform === 'darwin' ? 'Reveal in Finder' : 'Reveal in File Manager',
        click: () => shell.showItemInFolder(target.path)
      },
      { label: 'Copy Path', click: () => clipboard.writeText(target.path) },
      {
        label: 'Copy Relative Path',
        click: () =>
          clipboard.writeText(root ? path.relative(root, target.path) || '.' : target.path)
      }
    )
  }
  Menu.buildFromTemplate(template).popup({ window: win })
}

/**
 * Right-click on a row of the Changes list. Discard, open, and ignore go back
 * to the renderer (they touch tabs, or git through its own handler); the
 * clipboard and Finder items finish here.
 */
export function showChangeMenu(win: BrowserWindow, root: string, target: ChangeTarget): void {
  const send = (action: ChangeAction['action'], actionPath: string): void =>
    win.webContents.send('change-action', { action, path: actionPath } satisfies ChangeAction)
  const absolute = path.join(root, target.path)
  const extension = path.extname(target.path)
  const gone = target.status === 'deleted'
  const template: MenuItemConstructorOptions[] = [
    { label: 'Show Changes', click: () => send('open-diff', target.path) },
    { label: 'Open File', enabled: !gone, click: () => send('open-file', target.path) },
    { type: 'separator' },
    {
      label: target.status === 'untracked' ? 'Move to Trash…' : 'Discard Changes…',
      click: () => send('discard', target.path)
    },
    { type: 'separator' },
    {
      label: process.platform === 'darwin' ? 'Reveal in Finder' : 'Reveal in File Manager',
      enabled: !gone,
      click: () => shell.showItemInFolder(absolute)
    },
    { label: 'Copy Path', click: () => clipboard.writeText(absolute) },
    { label: 'Copy Relative Path', click: () => clipboard.writeText(target.path) }
  ]
  if (target.status === 'untracked') {
    template.push(
      { type: 'separator' },
      { label: 'Ignore File', click: () => send('ignore', `/${target.path}`) },
      ...(extension
        ? [
            {
              label: `Ignore All ${extension} Files`,
              click: (): void => send('ignore', `*${extension}`)
            }
          ]
        : [])
    )
  }
  Menu.buildFromTemplate(template).popup({ window: win })
}

/** Right-click on a commit in History. */
export function showCommitMenu(win: BrowserWindow, target: CommitTarget): void {
  const send = (action: CommitAction['action']): void =>
    win.webContents.send('commit-action', { action, sha: target.sha } satisfies CommitAction)
  const template: MenuItemConstructorOptions[] = [
    { label: 'Undo Commit…', enabled: target.isHead, click: () => send('undo') },
    { label: 'Reset to This Commit…', enabled: !target.isHead, click: () => send('reset') },
    { type: 'separator' },
    { label: 'Copy SHA', click: () => clipboard.writeText(target.sha) },
    { label: 'View on GitHub', enabled: target.hasRemoteUrl, click: () => send('view-online') }
  ]
  Menu.buildFromTemplate(template).popup({ window: win })
}

/** The status bar's indentation popup. */
export function showIndentMenu(
  win: BrowserWindow,
  current: { insertSpaces: boolean; tabSize: number }
): void {
  const send = (action: IndentAction): void => win.webContents.send('indent-action', action)
  const spaces = (size: number): MenuItemConstructorOptions => ({
    label: `Indent Using Spaces: ${size}`,
    type: 'checkbox',
    checked: current.insertSpaces && current.tabSize === size,
    click: () => send(`spaces-${size}` as IndentAction)
  })
  const template: MenuItemConstructorOptions[] = [
    spaces(2),
    spaces(4),
    spaces(8),
    {
      label: 'Indent Using Tabs',
      type: 'checkbox',
      checked: !current.insertSpaces,
      click: () => send('tabs')
    },
    { type: 'separator' },
    { label: 'Convert Indentation to Spaces', click: () => send('convert-to-spaces') },
    { label: 'Convert Indentation to Tabs', click: () => send('convert-to-tabs') },
    { type: 'separator' },
    { label: 'Detect Indentation from Content', click: () => send('detect') }
  ]
  Menu.buildFromTemplate(template).popup({ window: win })
}
