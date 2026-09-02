import { BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { is } from '@electron-toolkit/utils'
import type { MenuAction } from '../shared/types'

function sendToRenderer(action: MenuAction): void {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  win?.webContents.send('menu-action', action)
}

function action(id: MenuAction, label: string, accelerator: string): MenuItemConstructorOptions {
  return { id, label, accelerator, click: () => sendToRenderer(id) }
}

// Every editor command lives here so the shortcuts are real OS accelerators
// and show up in the menus. The renderer just reacts to the action name.
export function installMenu(): void {
  const isMac = process.platform === 'darwin'
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        action('open-folder', 'Open Folder…', 'CmdOrCtrl+O'),
        action('save', 'Save', 'CmdOrCtrl+S'),
        { type: 'separator' },
        action('refresh', 'Refresh Folder', 'CmdOrCtrl+Shift+R'),
        { type: 'separator' },
        action('close-tab', 'Close Tab', 'CmdOrCtrl+W'),
        isMac ? { role: 'close', accelerator: 'Shift+CmdOrCtrl+W' } : { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        action('toggle-sidebar', 'Toggle Sidebar', 'CmdOrCtrl+B'),
        { type: 'separator' },
        action('next-tab', 'Next Tab', 'CmdOrCtrl+Alt+Right'),
        action('previous-tab', 'Previous Tab', 'CmdOrCtrl+Alt+Left'),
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
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
