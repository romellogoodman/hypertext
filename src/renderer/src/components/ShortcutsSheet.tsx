import { useEffect } from 'react'
import { COMMANDS, type Command, type MenuName } from '@shared/commands'
import { Keys } from './Keys'

interface Props {
  onClose: () => void
}

interface Row {
  label: string
  accelerator: string
}

const MENU_TITLES: Record<MenuName, string> = {
  file: 'File',
  edit: 'Edit',
  view: 'View',
  git: 'Git',
  go: 'Go',
  help: 'Help'
}

// Shortcuts that are not app commands: tab numbers, the command bar's
// prefixes, and the Monaco defaults people reach for most.
const EXTRA_SECTIONS: Array<{ title: string; rows: Row[] }> = [
  {
    title: 'Tabs',
    rows: [
      { label: 'Jump to tab 1 to 9', accelerator: 'CmdOrCtrl+1' },
      { label: 'Close window', accelerator: 'CmdOrCtrl+Shift+W' }
    ]
  },
  {
    title: 'Command bar',
    rows: [
      { label: 'Go to file', accelerator: 'CmdOrCtrl+P' },
      { label: 'Go to line (type : and a number)', accelerator: 'CmdOrCtrl+P' },
      { label: 'Run a command (type >)', accelerator: 'CmdOrCtrl+Shift+P' },
      { label: 'Switch branch (type @)', accelerator: 'CmdOrCtrl+Shift+B' }
    ]
  },
  {
    title: 'Changes',
    rows: [
      { label: 'Commit the checked files', accelerator: 'CmdOrCtrl+Enter' },
      { label: 'Open the file from a diff', accelerator: 'Enter' }
    ]
  },
  {
    title: 'Editor',
    rows: [
      { label: 'Find', accelerator: 'CmdOrCtrl+F' },
      { label: 'Replace', accelerator: 'CmdOrCtrl+Alt+F' },
      { label: 'Add next occurrence to selection', accelerator: 'CmdOrCtrl+D' },
      { label: 'Select all occurrences', accelerator: 'CmdOrCtrl+Shift+L' },
      { label: 'Toggle line comment', accelerator: 'CmdOrCtrl+/' },
      { label: 'Move line up or down', accelerator: 'Alt+Up' },
      { label: 'Copy line up or down', accelerator: 'Shift+Alt+Down' },
      { label: 'Delete line', accelerator: 'CmdOrCtrl+Shift+K' },
      { label: 'Indent or outdent', accelerator: 'CmdOrCtrl+]' },
      { label: 'Fold or unfold region', accelerator: 'CmdOrCtrl+Alt+[' },
      { label: 'Format document', accelerator: 'Shift+Alt+F' },
      { label: 'Trigger suggestions', accelerator: 'Control+Space' }
    ]
  },
  {
    title: 'Window',
    rows: [
      { label: 'Zoom in, out, reset', accelerator: 'CmdOrCtrl+Plus' },
      { label: 'Full screen', accelerator: 'Control+CmdOrCtrl+F' }
    ]
  }
]

export function ShortcutsSheet({ onClose }: Props): React.JSX.Element {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const menus = (['file', 'edit', 'view', 'git', 'go', 'help'] as MenuName[]).map((menu) => ({
    title: MENU_TITLES[menu],
    rows: COMMANDS.filter(
      (command): command is Command & { accelerator: string } =>
        command.menu === menu && command.accelerator !== undefined
    ).map((command) => ({
      label: command.label.replace(/…$/, ''),
      accelerator: command.accelerator
    }))
  }))

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div
        className="sheet"
        role="dialog"
        aria-label="Keyboard shortcuts"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="sheet-header">
          <h2>Keyboard Shortcuts</h2>
          <button type="button" className="sheet-close" onClick={onClose} aria-label="Close">
            <Keys accelerator="Escape" />
          </button>
        </header>
        <div className="sheet-columns">
          {[...menus, ...EXTRA_SECTIONS].map((section) => (
            <section key={section.title}>
              <h3>{section.title}</h3>
              <dl>
                {section.rows.map((row) => (
                  <div className="hint" key={row.label}>
                    <dt>{row.label}</dt>
                    <dd>
                      <Keys accelerator={row.accelerator} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
