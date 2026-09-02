import { BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { is } from '@electron-toolkit/utils'
import { COMMANDS, type Command, type CommandId, type MenuName } from '../shared/commands'

function sendToRenderer(id: CommandId): void {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  win?.webContents.send('menu-action', id)
}

function item(command: Command): MenuItemConstructorOptions {
  return {
    id: command.id,
    label: command.label,
    accelerator: command.accelerator,
    click: () => sendToRenderer(command.id)
  }
}

/** Menu items for one menu, from the shared command list, separators between groups. */
function commandItems(menu: MenuName): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = []
  let group: number | null = null
  for (const command of COMMANDS.filter((candidate) => candidate.menu === menu)) {
    if (group !== null && command.group !== group) items.push({ type: 'separator' })
    items.push(item(command))
    group = command.group
  }
  return items
}

// Every editor command is a menu item so its shortcut is a real OS
// accelerator. The renderer just reacts to the command id.
export function installMenu(): void {
  const isMac = process.platform === 'darwin'
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        ...commandItems('file'),
        { type: 'separator' },
        isMac ? { role: 'close', accelerator: 'Shift+CmdOrCtrl+W' } : { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        ...commandItems('view'),
        { type: 'separator' },
        ...(is.dev
          ? [
              { role: 'reload' as const },
              { role: 'toggleDevTools' as const },
              { type: 'separator' as const }
            ]
          : []),
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { label: 'Go', submenu: commandItems('go') },
    { role: 'windowMenu' },
    { role: 'help', submenu: commandItems('help') }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
