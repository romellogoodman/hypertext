import { BrowserWindow, Menu, clipboard, shell, type MenuItemConstructorOptions } from 'electron'
import { spawn } from 'child_process'
import path from 'path'
import type { ContextAction, ContextTarget } from '../shared/types'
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
