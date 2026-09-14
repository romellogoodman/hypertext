import { BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { is } from '@electron-toolkit/utils'
import { COMMANDS, type Command, type CommandId, type MenuName } from '../shared/commands'
import { clearRecent, recentFolders, tildify } from './recent'
import { createWindow } from './windows'

// Commands go to the focused window's renderer. With every window closed
// (macOS keeps the app running), New Window is the one that still works.
function sendToRenderer(id: CommandId): void {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  if (win) win.webContents.send('menu-action', id)
  else if (id === 'new-window') createWindow()
}

/** A recent folder replaces the current window's; with Cmd held it gets a window of its own. */
function openRecent(target: string, event: Electron.KeyboardEvent): void {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  if (!win || (process.platform === 'darwin' ? event.metaKey : event.ctrlKey)) {
    createWindow({ initialPath: target })
    return
  }
  win.webContents.send('open-path', target)
}

/** File > Open Recent, rebuilt whenever the list changes. */
function recentSubmenu(): MenuItemConstructorOptions {
  const folders = recentFolders()
  const items: MenuItemConstructorOptions[] = folders.map((folder) => ({
    label: tildify(folder),
    click: (_item, _win, event) => openRecent(folder, event)
  }))
  if (items.length) items.push({ type: 'separator' })
  items.push({
    label: 'Clear Recent',
    enabled: folders.length > 0,
    click: () => {
      void clearRecent().then(installMenu)
    }
  })
  return { id: 'open-recent', label: 'Open Recent', submenu: items }
}

function item(command: Command): MenuItemConstructorOptions {
  return {
    id: command.id,
    label: command.label,
    ...(command.accelerator ? { accelerator: command.accelerator } : {}),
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

function withRecentAfterOpenFolder(
  items: MenuItemConstructorOptions[]
): MenuItemConstructorOptions[] {
  const at = items.findIndex((item) => item.id === 'open-folder')
  return at < 0 ? items : [...items.slice(0, at + 1), recentSubmenu(), ...items.slice(at + 1)]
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
        ...withRecentAfterOpenFolder(commandItems('file')),
        { type: 'separator' },
        isMac ? { role: 'close', accelerator: 'Shift+CmdOrCtrl+W' } : { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac ? [{ role: 'pasteAndMatchStyle' as const }] : []),
        { role: 'delete' },
        { role: 'selectAll' },
        { type: 'separator' },
        ...commandItems('edit')
      ]
    },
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
    { label: 'Git', submenu: commandItems('git') },
    { label: 'Go', submenu: commandItems('go') },
    { role: 'windowMenu' },
    { role: 'help', submenu: commandItems('help') }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
