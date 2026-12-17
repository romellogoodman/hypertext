// End-to-end smoke run against the built app (run `npm run build` first).
//
//   node scripts/smoke.mjs [folder-to-open] [screenshot-dir]
//
// Launches Electron with Playwright, opens a folder, opens files, edits and
// saves one, commits and undoes in the Changes view, switches theme, and
// writes screenshots. Exits non-zero if any step fails or the renderer
// throws. With no folder argument it copies scripts/fixture to a temp
// directory, makes it a git repo, and uses that. A folder you pass in is
// modified: a file named smoke-edit.txt is created inside it, and if it is
// a repository a commit is made and undone.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { execFile, execFileSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

const require = createRequire(import.meta.url)
const projectRoot = path.resolve(import.meta.dirname, '..')
const folder = process.argv[2]
  ? path.resolve(process.argv[2])
  : copyFixture(path.join(projectRoot, 'scripts', 'fixture'))
const shotDir = path.resolve(process.argv[3] ?? path.join(projectRoot, 'out', 'smoke'))
fs.mkdirSync(shotDir, { recursive: true })
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'hypertext-smoke-'))

function copyFixture(source) {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'hypertext-fixture-'))
  fs.cpSync(source, target, { recursive: true })
  // A git repo so the status decorations have something to show.
  try {
    const git = (...args) => execFileSync('git', args, { cwd: target, stdio: 'ignore' })
    git('init', '-q', '-b', 'main')
    // A local identity, so the app's own commits work on a machine (CI) with no global one.
    git('config', 'user.name', 'smoke')
    git('config', 'user.email', 'smoke@example.com')
    git('add', '-A')
    git('commit', '-qm', 'fixture')
  } catch {
    console.log('     (git not available; skipping repo setup)')
  }
  return target
}

const failures = []
const consoleErrors = []
let page

async function step(name, fn) {
  try {
    await fn()
    console.log(`ok   ${name}`)
  } catch (error) {
    failures.push(name)
    console.log(`FAIL ${name}\n     ${error.message.split('\n').slice(0, 8).join('\n     ')}`)
    // Menu commands go to the focused window and a blur saves dirty buffers,
    // so a run fails in odd places when another app takes focus mid-run.
    const focused = await page.evaluate(() => document.hasFocus()).catch(() => null)
    if (focused === false)
      console.log('     the window did not have focus: leave it in front and rerun')
  }
}

async function shot(name, target = page) {
  const file = path.join(shotDir, `${name}.png`)
  await target.screenshot({ path: file })
  console.log(`     screenshot ${file}`)
}

/**
 * Run a command in `target`'s window. The menu sends to the focused window,
 * which Playwright does not control once there are several; this goes
 * straight to the one asked for.
 */
async function command(target, id) {
  const win = await app.browserWindow(target)
  await win.evaluate(
    (browserWindow, action) => browserWindow.webContents.send('menu-action', action),
    id
  )
}

/** Wait until `fn` holds in any open window; resolves to that window's page. */
function inAnyWindow(fn, timeout) {
  return Promise.any(
    app
      .windows()
      .map((candidate) => candidate.waitForFunction(fn, null, { timeout }).then(() => candidate))
  )
}

/** Open the folder row named `name` if it is closed (clicking an open one would close it). */
async function expandNode(name) {
  const row = page.locator('.node[data-dir="true"]', {
    has: page.locator('.stem', { hasText: new RegExp(`^${name}$`) })
  })
  await row.first().waitFor({ timeout: 10_000 })
  if ((await row.first().getAttribute('data-expanded')) === 'false') await row.first().click()
}

/** Click the tree row whose label is exactly `name`. */
async function clickNode(name) {
  const row = page.locator('.node', {
    has: page.locator('.name', { hasText: new RegExp(`^${name}$`) })
  })
  await row.first().waitFor({ timeout: 10_000 })
  await row.first().click()
}

/** Launch the built app on the fixture and wire up renderer error capture. */
async function launchApp() {
  const app = await electron.launch({
    executablePath: require('electron'),
    // Chromium's sandbox needs user namespaces, which CI runners often block.
    args: [...(process.env.CI ? ['--no-sandbox'] : []), projectRoot, folder],
    env: {
      ...process.env,
      HYPERTEXT_USER_DATA: userData,
      HYPERTEXT_AUTO_CONFIRM: '1',
      // Save As cannot show its native dialog under Playwright; this answers it.
      HYPERTEXT_SAVE_AS_PATH: path.join(folder, 'untitled-saved.txt'),
      HYPERTEXT_OPEN_FILE_PATH: path.join(folder, 'docs', 'README.md')
    },
    timeout: 30_000
  })
  const page = await app.firstWindow()
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    // Monaco's word highlighter shares one query across editors and awaits a
    // model reference before reading it; a cursor or focus change in between
    // nulls the query and it logs a TypeError it has already caught. Benign,
    // and not ours (wordHighlighter.js, `query.modelInfo` after the await).
    if (message.text().includes('Unexpected error during occurrence request')) return
    consoleErrors.push(`console.error: ${message.text()}`)
  })
  return { app, page }
}

let app
;({ app, page } = await launchApp())

try {
  await step('opens the folder from argv and lists it', async () => {
    await page.waitForSelector('.tree-list', { timeout: 30_000 })
    const text = await page.locator('.sidebar-body:not([hidden])').innerText()
    for (const expected of ['src', 'package.json']) {
      if (!text.includes(expected)) throw new Error(`sidebar is missing ${expected}: ${text}`)
    }
    await shot('01-folder')
  })

  await step('opens a TypeScript file with Shiki highlighting', async () => {
    await expandNode('src')
    await clickNode('index.ts')
    await page.waitForSelector('.monaco-editor .view-lines', { timeout: 15_000 })
    await page.waitForFunction(
      () => document.querySelector('.view-lines')?.textContent?.includes('greet'),
      null,
      { timeout: 10_000 }
    )
    const language = await page.locator('.statusbar .language').textContent()
    if (language !== 'TypeScript') throw new Error(`language is ${language}`)
    // Wait until tokens are colorized: distinct mtk classes beyond the default.
    await page.waitForFunction(
      () =>
        new Set(
          [...document.querySelectorAll('.view-line span[class*="mtk"]')].map((s) => s.className)
        ).size >= 4,
      null,
      { timeout: 10_000 }
    )
    await shot('02-typescript')
  })

  await step('routes .tsx to the tsx grammar', async () => {
    await expandNode('components')
    await clickNode('Greeting.tsx')
    await page.waitForFunction(
      () => document.querySelector('.statusbar .language')?.textContent === 'TSX',
      null,
      { timeout: 10_000 }
    )
    await shot('03-tsx')
  })

  await step('shows a tab per open file and closes one from the File menu', async () => {
    const names = await page.locator('.tab .tab-name').allTextContents()
    if (names.join(',') !== 'index.ts,Greeting.tsx') throw new Error(`tabs are ${names.join(',')}`)
    const active = await page.locator('.tab.active .tab-name').textContent()
    if (active !== 'Greeting.tsx') throw new Error(`active tab is ${active}`)
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('close-tab').click())
    await page.waitForFunction(() => document.querySelectorAll('.tab').length === 1, null, {
      timeout: 5_000
    })
    const remaining = await page.locator('.tab.active .tab-name').textContent()
    if (remaining !== 'index.ts') throw new Error(`active tab after close is ${remaining}`)
    await shot('03b-tabs')
  })

  await step('labels files with type badges', async () => {
    const badge = await page
      .locator('.node', { has: page.locator('.name', { hasText: /^index\.ts$/ }) })
      .locator('.badge')
      .textContent()
    if (badge !== 'TS') throw new Error(`badge is ${badge}`)
  })

  await step('hides and shows the sidebar from the View menu', async () => {
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('toggle-sidebar').click()
    )
    await page.waitForFunction(() => !document.querySelector('.sidebar'), null, { timeout: 5_000 })
    await shot('03c-sidebar-hidden')
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('toggle-sidebar').click()
    )
    await page.waitForSelector('.sidebar', { timeout: 5_000 })
  })

  // The native context menu cannot be clicked by Playwright, so these send
  // the same messages main would after a menu choice.
  const sendContext = (action, target) =>
    app.evaluate(
      ({ BrowserWindow }, payload) => {
        BrowserWindow.getAllWindows()[0].webContents.send('context-action', payload)
      },
      { action, path: target }
    )

  await step('toggles the sidebar with the keyboard while the editor has focus', async () => {
    const key = process.platform === 'darwin' ? 'Meta+b' : 'Control+b'
    await page.locator('.monaco-editor .view-lines').first().click()
    await page.keyboard.press(key)
    await page.waitForFunction(() => !document.querySelector('.sidebar'), null, { timeout: 5_000 })
    await page.keyboard.press(key)
    await page.waitForSelector('.sidebar', { timeout: 5_000 })
  })

  await step('creates a file from the context menu', async () => {
    await sendContext('new-file', folder)
    await page.waitForSelector('.tree-input', { timeout: 5_000 })
    await page.keyboard.type('created.md')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('.tab.active .tab-name')?.textContent === 'created.md',
      null,
      { timeout: 10_000 }
    )
    if (!fs.existsSync(path.join(folder, 'created.md')))
      throw new Error('created.md is not on disk')
  })

  await step('renames a file from the context menu', async () => {
    await sendContext('rename', path.join(folder, 'created.md'))
    await page.waitForSelector('.tree-input', { timeout: 5_000 })
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
    await page.keyboard.type('renamed.md')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('.tab.active .tab-name')?.textContent === 'renamed.md',
      null,
      { timeout: 10_000 }
    )
    if (
      !fs.existsSync(path.join(folder, 'renamed.md')) ||
      fs.existsSync(path.join(folder, 'created.md'))
    ) {
      throw new Error('rename did not happen on disk')
    }
  })

  await step('creates a folder from the context menu', async () => {
    await sendContext('new-folder', folder)
    await page.waitForSelector('.tree-input', { timeout: 5_000 })
    await page.keyboard.type('newdir')
    await page.keyboard.press('Enter')
    await clickNode('newdir')
    if (!fs.statSync(path.join(folder, 'newdir')).isDirectory())
      throw new Error('newdir is not a directory')
    await shot('03d-tree-edits')
  })

  await step('moves a file to the Trash from the context menu', async () => {
    await sendContext('delete', path.join(folder, 'renamed.md'))
    await page.waitForFunction(
      () =>
        ![...document.querySelectorAll('.tab .tab-name')].some(
          (el) => el.textContent === 'renamed.md'
        ),
      null,
      { timeout: 10_000 }
    )
    await page.waitForFunction(
      () =>
        ![...document.querySelectorAll('.node .name')].some(
          (el) => el.textContent === 'renamed.md'
        ),
      null,
      { timeout: 10_000 }
    )
    if (fs.existsSync(path.join(folder, 'renamed.md')))
      throw new Error('renamed.md is still on disk')
  })

  await step('resizes the sidebar by dragging its edge', async () => {
    const before = (await page.locator('.sidebar').boundingBox()).width
    const sash = await page.locator('.sidebar-sash').boundingBox()
    await page.mouse.move(sash.x + sash.width / 2, sash.y + 200)
    await page.mouse.down()
    await page.mouse.move(sash.x + 120, sash.y + 200, { steps: 6 })
    await page.mouse.up()
    const after = (await page.locator('.sidebar').boundingBox()).width
    if (after < before + 80) throw new Error(`sidebar did not grow: ${before} -> ${after}`)
    const saved = await page.evaluate(() => localStorage.getItem('hypertext.sidebarWidth'))
    if (!saved) throw new Error('sidebar width was not remembered')
  })

  await step('sorts dotfiles first and keeps the extension of long names', async () => {
    const names = await page.evaluate(() =>
      [...document.querySelectorAll('ul[role="tree"] > li > .node')].map(
        (row) => row.querySelector('.name')?.textContent ?? ''
      )
    )
    const env = names.indexOf('.env')
    const blob = names.indexOf('blob.bin')
    const lastDir = names.indexOf('src')
    if (env < 0 || env > blob || env < lastDir) throw new Error(`root order: ${names.join(',')}`)
    await expandNode('docs')
    const long = page.locator('.node', { has: page.locator('.name', { hasText: 'a-very-long' }) })
    await long.waitFor({ timeout: 10_000 })
    const ext = await long.locator('.ext').textContent()
    const clipped = await long.locator('.stem').evaluate((el) => el.scrollWidth > el.clientWidth)
    if (ext !== '.md' || !clipped) throw new Error(`long name: ext=${ext} clipped=${clipped}`)
  })

  await step('folds single-child folder chains into one row', async () => {
    const chain = page.locator('.node', { has: page.locator('.name', { hasText: /^deep\/a\/b$/ }) })
    await chain.waitFor({ timeout: 10_000 })
    await chain.click()
    await clickNode('leaf.txt')
    await page.waitForFunction(
      () => document.querySelector('.tab.active .tab-name')?.textContent === 'leaf.txt',
      null,
      { timeout: 10_000 }
    )
  })

  await step('moves through the tree with the keyboard', async () => {
    const focused = () =>
      page.evaluate(
        () => document.activeElement?.closest('.node')?.querySelector('.name')?.textContent ?? null
      )
    const expanded = () => page.evaluate(() => document.activeElement?.dataset.expanded ?? null)
    await page.locator('.sidebar-body:not([hidden])').focus()
    if (!(await focused())) throw new Error('focus did not land on a row')
    await page.keyboard.press('Home')
    if ((await focused()) !== '.hidden') throw new Error(`Home landed on ${await focused()}`)
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => document.activeElement?.dataset.expanded === 'true', null, {
      timeout: 5_000
    })
    await page.keyboard.press('ArrowDown')
    if ((await focused()) !== 'config.ini') throw new Error(`Down landed on ${await focused()}`)
    await page.keyboard.press('ArrowLeft')
    if ((await focused()) !== '.hidden') throw new Error(`Left landed on ${await focused()}`)
    await page.keyboard.press('ArrowLeft')
    await page.waitForFunction(() => document.activeElement?.dataset.expanded === 'false', null, {
      timeout: 5_000
    })
    await page.keyboard.press('End')
    const last = await focused()
    if (!last || (await expanded()) !== null) throw new Error(`End landed on ${last}`)
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      (name) => document.querySelector('.tab.active .tab-name')?.textContent === name,
      last,
      { timeout: 10_000 }
    )
  })

  await step('reveals the active file in the sidebar', async () => {
    const src = page.locator('ul[role="tree"] > li > .node', {
      has: page.locator('.stem', { hasText: /^src$/ })
    })
    if ((await src.getAttribute('data-expanded')) === 'true') await src.click()
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('quick-open').click()
    )
    await page.waitForSelector('.command-input', { timeout: 5_000 })
    await page.keyboard.type('greet')
    await page.waitForFunction(
      () =>
        document.querySelector('.command-result.selected')?.textContent?.includes('Greeting.tsx'),
      null,
      { timeout: 10_000 }
    )
    await page.keyboard.press('Enter')
    // The folders above it open on their own and the row is marked active.
    await page
      .locator('.node.active', { has: page.locator('.name', { hasText: /^Greeting\.tsx$/ }) })
      .waitFor({ timeout: 10_000 })
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('reveal-in-sidebar').click()
    )
    await page.waitForFunction(() => document.activeElement?.classList.contains('active'), null, {
      timeout: 5_000
    })
    await shot('03f-reveal')
  })

  await step('moves a file by dropping it on a folder', async () => {
    fs.writeFileSync(path.join(folder, 'move-me.txt'), 'move me\n')
    const source = page.locator('.node', {
      has: page.locator('.name', { hasText: /^move-me\.txt$/ })
    })
    await source.waitFor({ timeout: 10_000 })
    const target = page.locator('ul[role="tree"] > li > .node', {
      has: page.locator('.stem', { hasText: /^newdir$/ })
    })
    await source.dragTo(target)
    const moved = path.join(folder, 'newdir', 'move-me.txt')
    for (let i = 0; i < 40 && !fs.existsSync(moved); i++) await page.waitForTimeout(250)
    if (!fs.existsSync(moved)) throw new Error('file was not moved on disk')
    if ((await target.getAttribute('data-expanded')) !== 'true') await target.click()
    await page
      .locator('ul[role="group"] .node', {
        has: page.locator('.name', { hasText: /^move-me\.txt$/ })
      })
      .waitFor({ timeout: 10_000 })
  })

  await step(
    'closes other tabs from the tab menu and lists the folder in Open Recent',
    async () => {
      const groupId = await page.evaluate(() =>
        document.querySelector('.editor-group.active')?.getAttribute('data-group')
      )
      await clickNode('script.py')
      await page.waitForFunction(() => document.querySelectorAll('.tab').length >= 2, null, {
        timeout: 5_000
      })
      // Keep index.ts active, which later steps drag between groups.
      await page.locator('.tab[title$="index.ts"]').click()
      const activeTitle = await page.locator('.tab.active').getAttribute('title')
      await app.evaluate(
        ({ BrowserWindow }, payload) => {
          BrowserWindow.getAllWindows()[0].webContents.send('tab-action', payload)
        },
        { action: 'close-others', path: activeTitle.split('\n')[0], groupId }
      )
      await page.waitForFunction(() => document.querySelectorAll('.tab').length === 1, null, {
        timeout: 5_000
      })
      const recent = await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu()
          .getMenuItemById('open-recent')
          .submenu.items.map((item) => item.label)
      )
      if (!recent.some((label) => label.endsWith(path.basename(folder)))) {
        throw new Error(`Open Recent shows ${recent.join(', ')}`)
      }
    }
  )

  await step('opens a single file from anywhere with Open File', async () => {
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('open-file').click())
    await page.waitForFunction(
      () => document.querySelector('.tab.active .tab-name')?.textContent === 'README.md',
      null,
      { timeout: 10_000 }
    )
  })

  await step('shows indentation in the status bar and changes it from the menu', async () => {
    await expandNode('src')
    await clickNode('index.ts')
    await page.waitForFunction(
      () => document.querySelector('.statusbar-item.indent')?.textContent === 'Spaces: 2',
      null,
      { timeout: 10_000 }
    )
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.send('indent-action', 'spaces-4')
    })
    await page.waitForFunction(
      () => document.querySelector('.statusbar-item.indent')?.textContent === 'Spaces: 4',
      null,
      { timeout: 5_000 }
    )
  })

  await step(
    'changes a setting in the Settings tab and it reaches settings.json and the editor',
    async () => {
      await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu().getMenuItemById('open-settings').click()
      )
      await page.waitForSelector('.settings-view', { timeout: 5_000 })
      await page.locator('input[name="fontSize"]').fill('16')
      const settingsFile = path.join(userData, 'settings.json')
      const readSettings = () => {
        try {
          return JSON.parse(fs.readFileSync(settingsFile, 'utf8'))
        } catch {
          return {}
        }
      }
      for (let i = 0; i < 20 && readSettings().fontSize !== 16; i++) {
        await page.waitForTimeout(250)
      }
      const saved = readSettings()
      if (saved.fontSize !== 16) throw new Error(`settings.json fontSize is ${saved.fontSize}`)
      await page.locator('select[name="autosaveDelay"]').selectOption('1000')
      await shot('03e-settings')
      await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu().getMenuItemById('close-tab').click()
      )
      await page.waitForFunction(() => !document.querySelector('.settings-view'), null, {
        timeout: 5_000
      })
      // The editor picked up the font size.
      const fontSize = await page.evaluate(
        () => getComputedStyle(document.querySelector('.monaco-editor .view-lines')).fontSize
      )
      if (fontSize !== '16px') throw new Error(`editor font size is ${fontSize}`)

      // Word wrap at a narrow column: README.md has lines past 40 characters,
      // and Monaco renders a wrapped continuation as a margin row with no
      // line-number cell.
      await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu().getMenuItemById('open-settings').click()
      )
      await page.waitForSelector('.settings-view', { timeout: 5_000 })
      await page.locator('input[name="wordWrap"]').check()
      await page.locator('input[name="wrapColumn"]').fill('40')
      for (let i = 0; i < 20 && readSettings().wrapColumn !== 40; i++) {
        await page.waitForTimeout(250)
      }
      if (readSettings().wrapColumn !== 40)
        throw new Error(`settings.json wrapColumn is ${readSettings().wrapColumn}`)
      await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu().getMenuItemById('close-tab').click()
      )
      await expandNode('docs')
      await clickNode('README.md')
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll('.editor-group.active .margin-view-overlays > div')].some(
            (row) => !row.querySelector('.line-numbers')
          ),
        null,
        { timeout: 5_000 }
      )
      await shot('03e-wrap-column')
      await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu().getMenuItemById('open-settings').click()
      )
      await page.waitForSelector('.settings-view', { timeout: 5_000 })
      await page.locator('input[name="wordWrap"]').uncheck()
      await page.locator('input[name="wrapColumn"]').fill('80')
      for (let i = 0; i < 20 && readSettings().wordWrap !== false; i++) {
        await page.waitForTimeout(250)
      }
      await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu().getMenuItemById('close-tab').click()
      )
      await page.waitForFunction(() => !document.querySelector('.settings-view'), null, {
        timeout: 5_000
      })
    }
  )

  await step('autosaves a changed file after the configured delay', async () => {
    await clickNode('script.py')
    await page.locator('.editor-group.active .monaco-editor .view-lines').click()
    await page.keyboard.press('End')
    await page.keyboard.type('  # autosaved')
    await page.waitForSelector('.tab.active.dirty', { timeout: 5_000 })
    await page.waitForFunction(() => !document.querySelector('.tab.active.dirty'), null, {
      timeout: 10_000
    })
    const onDisk = fs.readFileSync(path.join(folder, 'script.py'), 'utf8')
    if (!onDisk.includes('# autosaved')) throw new Error('autosave did not reach disk')
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('open-settings').click()
    )
    await page.waitForSelector('.settings-view', { timeout: 5_000 })
    await page.locator('select[name="autosaveDelay"]').selectOption('0')
    await page.locator('input[name="fontSize"]').fill('13')
    await page.waitForTimeout(400)
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('close-tab').click())
  })

  await step('saves when focus leaves the editor', async () => {
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('open-settings').click()
    )
    await page.waitForSelector('.settings-view', { timeout: 5_000 })
    await page.locator('input[name="autosaveOnFocusChange"]').check()
    await page.waitForTimeout(400)
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('close-tab').click())
    await clickNode('script.py')
    await page.locator('.editor-group.active .monaco-editor .view-lines').click()
    await page.keyboard.press('End')
    await page.keyboard.type('  # focus-saved')
    await page.waitForSelector('.tab.active.dirty', { timeout: 5_000 })
    // Focus leaves the editor for the sidebar.
    await page.locator('.sidebar-body:not([hidden])').focus()
    await page.waitForFunction(() => !document.querySelector('.tab.active.dirty'), null, {
      timeout: 10_000
    })
    const onDisk = fs.readFileSync(path.join(folder, 'script.py'), 'utf8')
    if (!onDisk.includes('# focus-saved')) throw new Error('save on focus change missed disk')
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('open-settings').click()
    )
    await page.waitForSelector('.settings-view', { timeout: 5_000 })
    await page.locator('input[name="autosaveOnFocusChange"]').uncheck()
    await page.waitForTimeout(400)
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('close-tab').click())
  })

  await step('formats with Format Document and on save, and says when it cannot', async () => {
    // A fresh file, so the fixture's other files keep the text later steps
    // look for. The fixture has no .prettierrc, so Prettier's defaults apply.
    const file = path.join(folder, 'format-me.ts')
    fs.writeFileSync(file, 'const  a={b:1,\n  c:2}\n')
    await clickNode('format-me.ts')
    await page.locator('.editor-group.active .monaco-editor .view-lines').click()
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('format-document').click()
    )
    await page.waitForFunction(
      () =>
        document
          .querySelector('.editor-group.active .view-lines')
          ?.textContent?.replace(/\u00a0/g, ' ')
          .includes('const a = { b: 1, c: 2 };'),
      null,
      { timeout: 10_000 }
    )
    await shot('03f-format-document')

    // Format on save: the setting, an unformatted edit, Cmd+S, disk.
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('open-settings').click()
    )
    await page.waitForSelector('.settings-view', { timeout: 5_000 })
    await page.locator('input[name="formatOnSave"]').check()
    await page.waitForTimeout(400)
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('close-tab').click())
    await clickNode('format-me.ts')
    await page.locator('.editor-group.active .monaco-editor .view-lines').click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+End' : 'Control+End')
    await page.keyboard.type('\nlet   d=3')
    await page.waitForSelector('.tab.active.dirty', { timeout: 5_000 })
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('save').click())
    await page.waitForFunction(() => !document.querySelector('.tab.active.dirty'), null, {
      timeout: 10_000
    })
    const onDisk = fs.readFileSync(file, 'utf8')
    if (!onDisk.includes('let d = 3;')) throw new Error(`format on save wrote:\n${onDisk}`)
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('open-settings').click()
    )
    await page.waitForSelector('.settings-view', { timeout: 5_000 })
    await page.locator('input[name="formatOnSave"]').uncheck()
    await page.waitForTimeout(400)
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('close-tab').click())

    // A file Prettier has no parser for says so instead of doing nothing.
    await clickNode('script.py')
    await page.locator('.editor-group.active .monaco-editor .view-lines').click()
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('format-document').click()
    )
    await page.waitForFunction(
      () =>
        document.querySelector('.statusbar .notice')?.textContent === 'No formatter for script.py',
      null,
      { timeout: 5_000 }
    )
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('close-tab').click())
  })

  await step('creates an untitled file with New File and saves it with a name', async () => {
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('new-untitled').click()
    )
    await page.waitForFunction(
      () => document.querySelector('.tab.active .tab-name')?.textContent === 'Untitled',
      null,
      { timeout: 5_000 }
    )
    await page.locator('.editor-group.active .monaco-editor .view-lines').click()
    await page.keyboard.type('hello untitled')
    await page.waitForSelector('.tab.active.dirty', { timeout: 5_000 })
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('save').click())
    await page.waitForFunction(
      () => document.querySelector('.tab.active .tab-name')?.textContent === 'untitled-saved.txt',
      null,
      { timeout: 10_000 }
    )
    const onDisk = fs.readFileSync(path.join(folder, 'untitled-saved.txt'), 'utf8')
    if (onDisk !== 'hello untitled') throw new Error(`saved content is ${JSON.stringify(onDisk)}`)
    if (await page.locator('.tab.active.dirty').count())
      throw new Error('tab still dirty after Save As')
    await clickNode('untitled-saved.txt')
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('close-tab').click())
  })

  await step('marks a file dirty after typing, then saves it', async () => {
    const target = path.join(folder, 'smoke-edit.txt')
    fs.writeFileSync(target, 'before')
    // No refresh: the watcher should surface the new file on its own.
    await clickNode('smoke-edit.txt')
    await page.waitForFunction(
      () => document.querySelector('.view-lines')?.textContent?.includes('before'),
      null,
      { timeout: 10_000 }
    )
    await page.locator('.monaco-editor .view-lines').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' after')
    await page.waitForSelector('.node.active .dirty-dot', { timeout: 5_000 })
    await page.waitForSelector('.statusbar .dirty-mark', { timeout: 5_000 })
    await shot('04-dirty')
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('save').click())
    await page.waitForFunction(() => !document.querySelector('.dirty-dot'), null, {
      timeout: 5_000
    })
    const onDisk = fs.readFileSync(target, 'utf8')
    if (onDisk !== 'before after') throw new Error(`file on disk is ${JSON.stringify(onDisk)}`)
  })

  await step('keeps the suggestion popup out of prose until asked', async () => {
    // smoke-edit.txt holds "before after", so a word list would have "before".
    const popup = () => page.locator('.suggest-widget.visible').count()
    await page.locator('.monaco-editor .view-lines').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' bef', { delay: 50 })
    await page.waitForTimeout(600)
    if ((await popup()) !== 0) throw new Error('suggestions opened while typing plain text')
    await page.keyboard.press('Control+Space')
    await page.waitForSelector('.suggest-widget.visible', { timeout: 5_000 })
    await page.keyboard.press('Escape')
    for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace')
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('save').click())
    await page.waitForFunction(() => !document.querySelector('.dirty-dot'), null, {
      timeout: 5_000
    })
    const onDisk = fs.readFileSync(path.join(folder, 'smoke-edit.txt'), 'utf8')
    if (onDisk !== 'before after') throw new Error(`file on disk is ${JSON.stringify(onDisk)}`)
  })

  await step('reloads a clean buffer when its file changes on disk', async () => {
    const target = path.join(folder, 'smoke-edit.txt')
    fs.writeFileSync(target, 'changed outside')
    await page.waitForFunction(
      () =>
        document
          .querySelector('.view-lines')
          ?.textContent?.replace(/\u00a0/g, ' ')
          .includes('changed outside'),
      null,
      { timeout: 10_000 }
    )
    if (await page.locator('.tab.active.conflict').count())
      throw new Error('clean reload was flagged as a conflict')
  })

  await step('flags a dirty buffer when its file changes on disk, then recovers', async () => {
    const target = path.join(folder, 'smoke-edit.txt')
    await page.locator('.monaco-editor .view-lines').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' local')
    await page.waitForSelector('.tab.active.dirty', { timeout: 5_000 })
    fs.writeFileSync(target, 'changed outside twice')
    await page.waitForSelector('.tab.active.conflict', { timeout: 10_000 })
    await page.waitForFunction(
      () => document.querySelector('.statusbar .path')?.textContent?.includes('Changed on disk'),
      null,
      { timeout: 5_000 }
    )
    await shot('04a-conflict')
    // Undo the local edit so the buffer is clean, then an outside change reloads it.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await page.waitForFunction(() => !document.querySelector('.tab.active.dirty'), null, {
      timeout: 5_000
    })
    fs.writeFileSync(target, 'changed outside thrice')
    await page.waitForFunction(
      () => document.querySelector('.view-lines')?.textContent?.includes('thrice'),
      null,
      { timeout: 10_000 }
    )
    await page.waitForFunction(() => !document.querySelector('.tab.conflict'), null, {
      timeout: 5_000
    })
  })

  await step('shows git status in the tree and the branch in the status bar', async () => {
    if (!fs.existsSync(path.join(folder, '.git'))) return
    await page.waitForFunction(
      () => document.querySelector('.statusbar .branch')?.textContent?.includes('main'),
      null,
      { timeout: 10_000 }
    )
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.node.git-untracked')].some((node) =>
          node.textContent?.includes('smoke-edit.txt')
        ),
      null,
      { timeout: 10_000 }
    )
    const letter = await page
      .locator('.node', { has: page.locator('.name', { hasText: /^smoke-edit\.txt$/ }) })
      .locator('.git-letter')
      .textContent()
    if (letter !== 'U') throw new Error(`git letter is ${letter}`)
    await shot('04b-git')
  })

  await step('marks folders with changes inside with a dot', async () => {
    // A change inside a clean folder: the folder keeps its color and gets a dot.
    fs.appendFileSync(path.join(folder, 'src', 'styles.css'), '\n/* smoke */\n')
    const src = page.locator('ul[role="tree"] > li > .node', {
      has: page.locator('.stem', { hasText: /^src$/ })
    })
    await src.locator('.git-dot').waitFor({ timeout: 15_000 })
    const title = await src.locator('.git-dot').getAttribute('title')
    if (title !== 'Contains changes') throw new Error(`dot title: ${title}`)
  })

  const hasRepo = fs.existsSync(path.join(folder, '.git'))
  const gitOut = (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8' }).trim()
  const changeRow = (name) =>
    page.locator('.change-row', {
      has: page.locator('.change-name', { hasText: new RegExp(`^${name.replace('.', '\\.')}$`) })
    })

  await step('lists working changes in the Changes view and opens a diff tab', async () => {
    if (!hasRepo) return
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('show-changes').click()
    )
    await page.waitForSelector('.changes-view', { timeout: 10_000 })
    await changeRow('smoke-edit.txt').waitFor({ timeout: 10_000 })
    const modified = changeRow('styles.css')
    await modified.waitFor({ timeout: 10_000 })
    const letter = await modified.locator('.git-letter').textContent()
    if (letter !== 'M') throw new Error(`styles.css letter is ${letter}`)
    await modified.locator('.change-open').click()
    // The diff renders into a shadow root; a line inside it means it drew.
    await page.waitForFunction(
      () => {
        const host = document.querySelector('.diff-file')
        return (host?.shadowRoot?.querySelectorAll('[data-line]').length ?? 0) > 0
      },
      null,
      { timeout: 15_000 }
    )
    const tab = await page.locator('.tab.active .tab-name').textContent()
    if (tab !== 'styles.css (changes)') throw new Error(`active tab is ${tab}`)
    const language = await page.locator('.statusbar .language').textContent()
    if (language !== 'Diff') throw new Error(`language is ${language}`)
    await shot('04c-changes')
  })

  await step('commits the checked files, then undoes the commit', async () => {
    if (!hasRepo) return
    await page.fill('.commit-summary-input', 'Smoke commit')
    await page.click('.commit-button')
    await page.waitForSelector('.undo-bar', { timeout: 15_000 })
    const subject = gitOut('log', '-1', '--format=%s')
    if (subject !== 'Smoke commit') throw new Error(`last commit is ${subject}`)
    await page.waitForFunction(() => document.querySelectorAll('.change-row').length === 0, null, {
      timeout: 10_000
    })
    await shot('04d-committed')
    await page.click('.undo-bar button')
    await page.waitForFunction(
      () => document.querySelector('.commit-summary-input')?.value === 'Smoke commit',
      null,
      { timeout: 10_000 }
    )
    await changeRow('smoke-edit.txt').waitFor({ timeout: 10_000 })
    if (gitOut('log', '-1', '--format=%s') === 'Smoke commit')
      throw new Error('undo left the commit')
    await page.fill('.commit-summary-input', '')
  })

  await step('lists history and opens a commit page', async () => {
    if (!hasRepo) return
    await page.locator('.changes-tabs button', { hasText: 'History' }).click()
    const row = page.locator('.commit-row', { hasText: 'fixture' })
    await row.waitFor({ timeout: 10_000 })
    await row.click()
    await page.waitForSelector('.commit-view .commit-title', { timeout: 10_000 })
    await page.waitForFunction(() => document.querySelectorAll('.commit-file').length > 0, null, {
      timeout: 10_000
    })
    const title = await page.locator('.commit-title').textContent()
    if (title !== 'fixture') throw new Error(`commit title is ${title}`)
    await shot('04e-commit')
    // Leave the tabs and the sidebar as the steps after this expect them.
    for (const name of [/^fixture$/, /^styles\.css \(changes\)$/]) {
      await page.locator('.tab-name', { hasText: name }).click()
      await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu().getMenuItemById('close-tab').click()
      )
    }
    await page.locator('.changes-tabs button', { hasText: 'Changes' }).click()
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('show-explorer').click()
    )
  })

  await step('publishes, pulls, and pushes against a local remote', async () => {
    if (!hasRepo) return
    const until = async (what, done) => {
      for (let i = 0; i < 60 && !done(); i++) await page.waitForTimeout(250)
      if (!done()) throw new Error(what)
    }
    const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'hypertext-remote-'))
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'hypertext-elsewhere-'))
    const gitIn = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
    gitIn(remote, 'init', '-q', '--bare', '-b', 'main')
    gitOut('remote', 'add', 'origin', remote)
    // No upstream yet, so Push publishes the branch.
    await command(page, 'git-push')
    await until('the branch was not published', () => {
      try {
        return gitIn(remote, 'rev-parse', 'main') === gitOut('rev-parse', 'HEAD')
      } catch {
        return false
      }
    })
    if (gitOut('rev-parse', '--abbrev-ref', '@{upstream}') !== 'origin/main')
      throw new Error('publishing set no upstream')
    // A commit made in another clone arrives with Pull. The app learns of
    // the upstream on its next status refresh, so ask until it has.
    gitIn(elsewhere, 'clone', '-q', remote, '.')
    gitIn(elsewhere, 'config', 'user.name', 'smoke')
    gitIn(elsewhere, 'config', 'user.email', 'smoke@example.com')
    gitIn(elsewhere, 'commit', '-q', '--allow-empty', '-m', 'From elsewhere')
    gitIn(elsewhere, 'push', '-q')
    for (let i = 0; i < 10 && gitOut('log', '-1', '--format=%s') !== 'From elsewhere'; i++) {
      await command(page, 'git-pull')
      await page.waitForTimeout(1000)
    }
    if (gitOut('log', '-1', '--format=%s') !== 'From elsewhere')
      throw new Error('pull did not bring the remote commit')
    // A commit made here leaves with Push.
    gitOut('commit', '-q', '--allow-empty', '-m', 'Local work')
    await command(page, 'git-push')
    await until(
      'push did not reach the remote',
      () => gitIn(remote, 'log', '-1', '--format=%s', 'main') === 'Local work'
    )
    for (const dir of [remote, elsewhere]) fs.rmSync(dir, { recursive: true, force: true })
  })

  await step('opens a file from Go to File', async () => {
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('quick-open').click()
    )
    await page.waitForSelector('.command-input', { timeout: 5_000 })
    await page.keyboard.type('greet')
    await page.waitForFunction(
      () =>
        document.querySelector('.command-result.selected')?.textContent?.includes('Greeting.tsx'),
      null,
      { timeout: 10_000 }
    )
    await shot('04c-quick-open')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('.tab.active .tab-name')?.textContent === 'Greeting.tsx',
      null,
      { timeout: 5_000 }
    )
    if (await page.locator('.command-input').count()) throw new Error('command bar stayed open')
  })

  await step('jumps to a line with :', async () => {
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('quick-open').click()
    )
    await page.waitForSelector('.command-input', { timeout: 5_000 })
    await page.keyboard.type(':3')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('.line-numbers.active-line-number')?.textContent === '3',
      null,
      { timeout: 5_000 }
    )
  })

  await step('runs a command from the > palette', async () => {
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('command-palette').click()
    )
    await page.waitForSelector('.command-input', { timeout: 5_000 })
    const value = await page.locator('.command-input').inputValue()
    if (value !== '>') throw new Error(`palette opened with ${JSON.stringify(value)}`)
    await page.keyboard.type('toggle side')
    await page.waitForFunction(
      () =>
        document.querySelector('.command-result.selected')?.textContent?.includes('Toggle Sidebar'),
      null,
      { timeout: 5_000 }
    )
    await shot('04d-palette')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => !document.querySelector('.sidebar'), null, { timeout: 5_000 })
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('toggle-sidebar').click()
    )
    await page.waitForSelector('.sidebar', { timeout: 5_000 })
  })

  await step('shows and dismisses the keyboard shortcuts sheet', async () => {
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('keyboard-shortcuts').click()
    )
    await page.waitForSelector('.sheet', { timeout: 5_000 })
    await shot('04e-shortcuts')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 5_000 })
  })

  await step('splits the editor and moves focus between groups', async () => {
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('split-right').click()
    )
    await page.waitForFunction(
      () => document.querySelectorAll('.editor-group').length === 2,
      null,
      {
        timeout: 5_000
      }
    )
    // The new group is active and shows the same file.
    const names = await page.locator('.editor-group.active .tab.active .tab-name').allTextContents()
    if (names.length !== 1) throw new Error(`active group has ${names.length} active tabs`)
    const groupsBefore = await page.evaluate(() =>
      [...document.querySelectorAll('.editor-group')].map((el) => el.classList.contains('active'))
    )
    if (!groupsBefore[1] || groupsBefore[0])
      throw new Error('the new right-hand group should be active')
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('focus-group-left').click()
    )
    await page.waitForFunction(
      () => document.querySelectorAll('.editor-group')[0]?.classList.contains('active'),
      null,
      { timeout: 5_000 }
    )
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('split-down').click()
    )
    await page.waitForFunction(
      () => document.querySelectorAll('.editor-group').length === 3,
      null,
      {
        timeout: 5_000
      }
    )
    await shot('04g-splits')
    // Closing the only tab in the new group closes the group.
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('close-tab').click())
    await page.waitForFunction(
      () => document.querySelectorAll('.editor-group').length === 2,
      null,
      {
        timeout: 5_000
      }
    )
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('focus-group-right').click()
    )
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('close-tab').click())
    await page.waitForFunction(
      () => document.querySelectorAll('.editor-group').length === 1,
      null,
      {
        timeout: 5_000
      }
    )
    const saved = await page.evaluate(() =>
      Object.keys(localStorage).some((key) => key.startsWith('hypertext.layout:'))
    )
    if (!saved) throw new Error('layout was not persisted')
  })

  await step(
    'drags a tab to an edge to split, resizes with the sash, drags it back to merge',
    async () => {
      const editor = page.locator('.editor-group .editor').first()
      const box = await editor.boundingBox()
      await page.dragAndDrop('.editor-group .tab[title$="index.ts"]', '.editor-group .editor', {
        targetPosition: { x: Math.round(box.width * 0.92), y: Math.round(box.height * 0.5) }
      })
      await page.waitForFunction(
        () => document.querySelectorAll('.editor-group').length === 2,
        null,
        {
          timeout: 5_000
        }
      )
      const rightTabs = await page
        .locator('.editor-group')
        .nth(1)
        .locator('.tab-name')
        .allTextContents()
      const leftTabs = await page
        .locator('.editor-group')
        .nth(0)
        .locator('.tab-name')
        .allTextContents()
      if (rightTabs.join() !== 'index.ts' || leftTabs.includes('index.ts')) {
        throw new Error(`after drop: left=${leftTabs.join()} right=${rightTabs.join()}`)
      }
      await shot('04h-drop-split')

      const sash = page.locator('.sash').first()
      const sashBox = await sash.boundingBox()
      const widthBefore = (await page.locator('.editor-group').first().boundingBox()).width
      await page.mouse.move(sashBox.x + sashBox.width / 2, sashBox.y + sashBox.height / 2)
      await page.mouse.down()
      await page.mouse.move(sashBox.x - 160, sashBox.y + sashBox.height / 2, { steps: 8 })
      await page.mouse.up()
      const widthAfter = (await page.locator('.editor-group').first().boundingBox()).width
      if (widthAfter > widthBefore - 100)
        throw new Error(`sash did not resize: ${widthBefore} -> ${widthAfter}`)

      // Drop on the first tab itself, not at the strip's left edge: with many
      // tabs and a small window (CI) the strip is scrolled, and x=8 of the
      // strip is past the midpoint of a half-hidden tab. Playwright scrolls
      // the target tab into view before dropping.
      await page
        .locator('.editor-group:has(.tab[title$="index.ts"]) .tab[title$="index.ts"]')
        .dragTo(page.locator('.editor-group').first().locator('.tab').first(), {
          targetPosition: { x: 4, y: 12 }
        })
      await page.waitForFunction(
        () => document.querySelectorAll('.editor-group').length === 1,
        null,
        {
          timeout: 5_000
        }
      )
      const tabs = await page.locator('.tab-name').allTextContents()
      if (tabs[0] !== 'index.ts') throw new Error(`tab order after merge: ${tabs.join()}`)
    }
  )

  await step('searches across files from the sidebar', async () => {
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('find-in-files').click()
    )
    await page.waitForSelector('.search-input:focus', { timeout: 5_000 })
    // Case-sensitive whole word, so "Greeting" is not a hit.
    await page.locator('.search-toggle[title="Match Case"]').click()
    await page.locator('.search-toggle[title="Match Whole Word"]').click()
    await page.locator('.search-input').fill('greet')
    await page.waitForFunction(() => document.querySelectorAll('.search-file').length >= 2, null, {
      timeout: 15_000
    })
    await shot('04f-search')
    await page.locator('.search-match').first().click()
    await page.waitForSelector('.monaco-editor .selected-text', { timeout: 5_000 })
  })

  await step('replaces across files from the sidebar', async () => {
    await page.locator('.search-expander').click()
    await page.locator('.replace-input').fill('salute')
    await page.locator('.search-toggle[title="Replace All"]').click()
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.search-file').length === 0 &&
        /No results/.test(document.querySelector('.search-status')?.textContent ?? ''),
      null,
      { timeout: 15_000 }
    )
    const greeting = fs.readFileSync(path.join(folder, 'src/components/Greeting.tsx'), 'utf8')
    const index = fs.readFileSync(path.join(folder, 'src/index.ts'), 'utf8')
    if (!greeting.includes('salute(') || !index.includes('salute('))
      throw new Error('replace did not reach disk')
    if (/\bgreet\b/.test(greeting) || /\bgreet\b/.test(index))
      throw new Error('some occurrences remain')
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('show-explorer').click()
    )
    await page.waitForSelector('.tree-list', { timeout: 5_000 })
  })

  await step('switches to a light theme and recolors the chrome', async () => {
    const before = await page.evaluate(
      () => getComputedStyle(document.querySelector('.sidebar')).backgroundColor
    )
    await page.selectOption('.theme-select', 'github-light')
    await page.waitForFunction(
      (previous) =>
        getComputedStyle(document.querySelector('.sidebar')).backgroundColor !== previous,
      before,
      { timeout: 5_000 }
    )
    const editorBg = await page.evaluate(
      () => getComputedStyle(document.querySelector('.monaco-editor')).backgroundColor
    )
    const [r, g, b] = editorBg.match(/\d+/g).map(Number)
    if (r + g + b < 600) throw new Error(`editor background still dark: ${editorBg}`)
    await shot('05-light-theme')
  })

  await step('refuses a binary file with a status bar notice', async () => {
    if (!fs.existsSync(path.join(folder, 'blob.bin'))) return
    await clickNode('blob.bin')
    await page.waitForFunction(
      () => /binary/i.test(document.querySelector('.statusbar .path')?.textContent ?? ''),
      null,
      { timeout: 5_000 }
    )
  })

  await step('shows an image in a viewer', async () => {
    await expandNode('docs')
    await clickNode('diagram.png')
    await page.waitForFunction(
      () => {
        const img = document.querySelector('.image-viewer img')
        return img instanceof HTMLImageElement && img.complete && img.naturalWidth === 64
      },
      null,
      { timeout: 10_000 }
    )
    const caption = await page.locator('.viewer-caption').textContent()
    if (!caption.includes('64 × 48')) throw new Error(`caption: ${caption}`)
    const language = await page.locator('.statusbar .language').textContent()
    if (language !== 'Image') throw new Error(`language is ${language}`)
    await shot('04i-image')
  })

  await step("shows a PDF in Chromium's viewer", async () => {
    await clickNode('spec.pdf')
    await page.waitForSelector('.pdf-frame', { timeout: 10_000 })
    const src = await page.locator('.pdf-frame').getAttribute('src')
    if (!src.startsWith('hypertext-file://')) throw new Error(`frame src: ${src}`)
    // The viewer lives in a plugin frame Playwright cannot read; give it a
    // moment to paint and check the screenshot.
    await page.waitForTimeout(1_500)
    await shot('04j-pdf')
  })

  await step('toggles a Markdown preview in the same tab', async () => {
    await clickNode('README.md')
    await page.waitForFunction(
      () => document.querySelector('.tab.active .tab-name')?.textContent === 'README.md',
      null,
      { timeout: 5_000 }
    )
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('toggle-preview').click()
    )
    await page.waitForFunction(
      () => document.querySelector('.markdown-body h1')?.textContent === 'Fixture project',
      null,
      { timeout: 10_000 }
    )
    // The fence is highlighted by Shiki once its grammar has loaded.
    await page.waitForFunction(
      () => document.querySelector('.markdown-body pre.shiki') !== null,
      null,
      { timeout: 10_000 }
    )
    await shot('04k-markdown-preview')
    // An anchor link scrolls the preview to the heading with that GitHub-style
    // id: it lands at the top, or as close as the content below it allows.
    await page.locator('.markdown-body a[href="#the-end"]').click()
    await page.waitForFunction(
      () => {
        const view = document.querySelector('.markdown-view')
        const heading = document.getElementById('the-end')
        if (!view || !heading || view.scrollTop === 0) return false
        const offset = heading.getBoundingClientRect().top - view.getBoundingClientRect().top
        const atBottom = view.scrollTop + view.clientHeight >= view.scrollHeight - 1
        return (offset >= 0 && offset < 48) || (atBottom && offset < view.clientHeight)
      },
      null,
      { timeout: 5_000 }
    )
    await shot('04l-markdown-anchor')
    // Back through the status bar button, which reads Edit while previewing.
    const toggle = page.locator('.statusbar .preview-toggle')
    if ((await toggle.textContent()) !== 'Edit') throw new Error('toggle should read Edit')
    await toggle.click()
    await page.waitForFunction(
      () =>
        !document.querySelector('.markdown-body') &&
        document.querySelector('.editor-group.active .editor:not([hidden])') !== null,
      null,
      { timeout: 5_000 }
    )
  })

  await step('edits Markdown in live preview, with the markup hidden', async () => {
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('toggle-live-preview').click()
    )
    await page.waitForSelector('.editor-group.active .live-preview .cm-editor', { timeout: 10_000 })
    // Away from the cursor, emphasis loses its stars and tasks become checkboxes.
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.live-preview .cm-line')].some(
          (line) => line.textContent === 'Some bold text, a link, and code:'
        ) && document.querySelectorAll('.live-preview .cm-lp-task').length === 2,
      null,
      { timeout: 10_000 }
    )
    await shot('04m-live-preview')
    // A checkbox edits the buffer: the tab goes dirty, and undo takes it back.
    await page.locator('.live-preview .cm-lp-task:not(:checked)').first().click()
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.live-preview .cm-lp-task:checked').length === 2 &&
        document.querySelector('.tab.active')?.classList.contains('dirty'),
      null,
      { timeout: 5_000 }
    )
    await page.locator('.live-preview .cm-content').focus()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.live-preview .cm-lp-task:checked').length === 1 &&
        !document.querySelector('.tab.active')?.classList.contains('dirty'),
      null,
      { timeout: 5_000 }
    )
    // Back to the source through the status bar's Live button, pressed while on.
    const live = page.locator('.statusbar .live-toggle')
    if ((await live.getAttribute('aria-pressed')) !== 'true')
      throw new Error('the Live button should read pressed')
    await live.click()
    await page.waitForFunction(
      () =>
        !document.querySelector('.live-preview') &&
        document.querySelector('.editor-group.active .editor:not([hidden])') !== null,
      null,
      { timeout: 5_000 }
    )
  })

  await step('shows the React parts of MDX as code in live preview', async () => {
    const mdx = path.join(folder, 'docs', 'post.mdx')
    fs.writeFileSync(
      mdx,
      'import { Chart } from \'./Chart\'\n\n# A **post**\n\nInline <Badge tone="new" /> here.\n\n<Chart\n  data={[1, 2]}\n/>\n'
    )
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('toggle-live-preview').click()
    )
    await clickNode('post.mdx')
    // The import and the JSX block are code lines; the heading is live
    // Markdown; the inline tag is a code box. All of it colored by tsx.
    await page.waitForFunction(
      () => {
        const lines = [...document.querySelectorAll('.live-preview .cm-line')]
        const text = (start) => lines.find((line) => line.textContent.startsWith(start))
        return (
          text('import')?.classList.contains('cm-lp-code') &&
          text('<Chart')?.classList.contains('cm-lp-code') &&
          text('A post') !== undefined &&
          [...document.querySelectorAll('.live-preview .cm-lp-inline-code')]
            .map((piece) => piece.textContent)
            .join('')
            .includes('<Badge') &&
          text('import')?.querySelector('[style*="color"]') !== null
        )
      },
      null,
      { timeout: 10_000 }
    )
    await shot('04m-live-preview-mdx')
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('close-tab').click())
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('toggle-live-preview').click()
    )
    fs.rmSync(mdx)
  })

  await step('opens an SVG as text and toggles its preview', async () => {
    await clickNode('logo.svg')
    await page.waitForFunction(
      () =>
        document.querySelector('.tab.active .tab-name')?.textContent === 'logo.svg' &&
        document.querySelector('.editor-group.active .editor:not([hidden]) .view-line') !== null,
      null,
      { timeout: 5_000 }
    )
    const language = await page.locator('.statusbar .language').textContent()
    if (language !== 'XML') throw new Error(`language is ${language}`)
    const toggle = page.locator('.statusbar .preview-toggle')
    if ((await toggle.textContent()) !== 'Preview') throw new Error('toggle should read Preview')
    await toggle.click()
    await page.waitForFunction(
      () => {
        const img = document.querySelector('.image-viewer.vector img')
        return img instanceof HTMLImageElement && img.complete && img.naturalWidth === 48
      },
      null,
      { timeout: 10_000 }
    )
    // The caption follows the image's load event by a render.
    await page.waitForFunction(
      () => document.querySelector('.viewer-caption')?.textContent?.includes('48 × 32'),
      null,
      { timeout: 5_000 }
    )
    await shot('04m-svg-preview')
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('toggle-preview').click()
    )
    await page.waitForFunction(
      () =>
        !document.querySelector('.image-viewer') &&
        document.querySelector('.editor-group.active .editor:not([hidden])') !== null,
      null,
      { timeout: 5_000 }
    )
  })

  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'hypertext-other-'))
  const handOver = (target) =>
    app.evaluate(({ app: electronApp }, handed) => {
      electronApp.emit('open-file', { preventDefault() {} }, handed)
    }, target)

  await step(
    'opens a file handed over by the OS (Dock drop, Open With) as a loose tab',
    async () => {
      const file = path.join(other, 'hello.md')
      fs.writeFileSync(file, '# hello from elsewhere\n')
      await handOver(file)
      await page.waitForFunction(
        () => document.querySelector('.tab.active .tab-name')?.textContent === 'hello.md',
        null,
        { timeout: 10_000 }
      )
      const title = await page.locator('.title-search').getAttribute('placeholder')
      if (!title.startsWith('hypertext-fixture')) throw new Error(`folder switched: ${title}`)
    }
  )

  await step('opens a folder handed over by the OS in a new window', async () => {
    const opened = app.waitForEvent('window', { timeout: 15_000 })
    await handOver(other)
    const second = await opened
    await second.waitForSelector('.tree-list', { timeout: 30_000 })
    await second.waitForFunction(
      (name) => document.querySelector('.title-search')?.getAttribute('placeholder') === name,
      path.basename(other),
      { timeout: 10_000 }
    )
    // A second hand-off of the same folder finds that window instead of opening another.
    await handOver(other)
    await page.waitForTimeout(500)
    if (app.windows().length !== 2) throw new Error(`${app.windows().length} windows open`)
    const title = await page.locator('.title-search').getAttribute('placeholder')
    if (!title.startsWith('hypertext-fixture')) throw new Error(`first window switched: ${title}`)
    await shot('04n-second-window', second)
  })

  await step('switches folders from the ~ picker, then closes the window', async () => {
    // In the new window the picker leaves its own folder out, so the fixture
    // is first and Enter switches to it.
    const second = app.windows().find((candidate) => candidate !== page)
    await command(second, 'recent-folders')
    await second.waitForSelector('.command-input', { timeout: 5_000 })
    const value = await second.locator('.command-input').inputValue()
    if (value !== '~') throw new Error(`picker opened with ${JSON.stringify(value)}`)
    await second.waitForFunction(
      () =>
        document
          .querySelector('.command-result.selected .result-name')
          ?.textContent?.startsWith('hypertext-fixture'),
      null,
      { timeout: 5_000 }
    )
    await shot('04m-recent-folders', second)
    await second.keyboard.press('Enter')
    await second.waitForFunction(
      () =>
        document
          .querySelector('.title-search')
          ?.getAttribute('placeholder')
          ?.startsWith('hypertext-fixture'),
      null,
      { timeout: 10_000 }
    )
    const win = await app.browserWindow(second)
    await win.evaluate((browserWindow) => browserWindow.close())
    for (let i = 0; i < 40 && app.windows().length > 1; i++) await page.waitForTimeout(250)
    if (app.windows().length !== 1) throw new Error('the second window did not close')
    fs.rmSync(other, { recursive: true, force: true })
  })

  await step('keeps unsaved buffers across a quit (hot exit)', async () => {
    await page.waitForFunction(() => document.querySelectorAll('.tab').length > 0, null, {
      timeout: 10_000
    })
    await expandNode('src')
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().getMenuItemById('new-untitled').click()
    )
    await page.waitForFunction(
      () => document.querySelector('.tab.active .tab-name')?.textContent === 'Untitled',
      null,
      { timeout: 5_000 }
    )
    await page.locator('.monaco-editor .view-lines').first().click()
    await page.keyboard.type('survives')
    await clickNode('index.ts')
    await page.locator('.monaco-editor .view-lines').first().click()
    await page.keyboard.type('hotexit')
    // Backups land on their own, without waiting for the quit.
    const backupsDir = path.join(userData, 'backups')
    const countBackups = () => (fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir).length : 0)
    for (let i = 0; i < 40 && countBackups() < 2; i++) await page.waitForTimeout(250)
    if (countBackups() < 2) throw new Error(`${countBackups()} backup files, expected 2`)
    const exited = app.waitForEvent('close', { timeout: 15_000 })
    await app.evaluate(({ app }) => app.quit()).catch(() => {})
    await exited
    ;({ app, page } = await launchApp())
    await page.waitForSelector('.tree-list', { timeout: 30_000 })
    await page.waitForFunction(
      () => document.querySelector('.statusbar .path')?.textContent?.includes('Restored 2'),
      null,
      { timeout: 15_000 }
    )
    const dirtyTabs = await page.evaluate(() =>
      [...document.querySelectorAll('.tab.dirty .tab-name')].map((el) => el.textContent)
    )
    for (const name of ['Untitled', 'index.ts']) {
      if (!dirtyTabs.includes(name)) throw new Error(`dirty tabs after relaunch: ${dirtyTabs}`)
    }
    await page
      .locator('.tab', { has: page.locator('.tab-name', { hasText: /^Untitled$/ }) })
      .click()
    await page.waitForFunction(
      () => document.querySelector('.monaco-editor .view-lines')?.textContent?.includes('survives'),
      null,
      { timeout: 5_000 }
    )
    await shot('06-hot-exit')
  })

  // The `hypertext` command, run the way the installed script runs it: the
  // Electron binary in Node mode with the built CLI entry. --app-dir makes a
  // cold start launch `electron <projectRoot>`; here the app is already up.
  const cli = (args, options = {}) =>
    new Promise((resolve) => {
      const child = execFile(
        require('electron'),
        [path.join(projectRoot, 'out', 'main', 'cli.js'), '--app-dir', projectRoot, ...args],
        {
          cwd: options.cwd ?? folder,
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HYPERTEXT_USER_DATA: userData }
        },
        (error, stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr })
      )
      if (options.input !== undefined) child.stdin.end(options.input)
    })
  const cliDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hypertext-cli-'))
  fs.writeFileSync(path.join(cliDir, 'cli.txt'), 'one\ntwo\nthree four\n')
  /** The window the command opened for cliDir. */
  let cliPage = page

  await step('opens folders and files from the command line, with line:column', async () => {
    const version = await cli(['--version'])
    if (version.code !== 0 || !/^\d+\.\d+\.\d+/.test(version.stdout.trim())) {
      throw new Error(`--version: ${version.code} ${version.stdout} ${version.stderr}`)
    }
    const help = await cli(['--help'])
    if (!help.stdout.includes('Usage: hypertext')) throw new Error('--help printed nothing')
    // A folder not open anywhere gets a window of its own.
    const newWindow = app.waitForEvent('window', { timeout: 15_000 })
    const opened = await cli(['.'], { cwd: cliDir })
    if (opened.code !== 0) throw new Error(`cli exited ${opened.code}: ${opened.stderr}`)
    cliPage = await newWindow
    await cliPage.waitForFunction(
      (name) => document.querySelector('.title-search')?.getAttribute('placeholder') === name,
      path.basename(cliDir),
      { timeout: 15_000 }
    )
    // A file inside that folder lands in its window.
    await cli(['--reveal', 'cli.txt'], { cwd: cliDir })
    await cliPage.waitForFunction(
      () =>
        document.querySelector('.tab.active .tab-name')?.textContent === 'cli.txt' &&
        document.activeElement?.classList.contains('active') &&
        document.activeElement?.classList.contains('node'),
      null,
      { timeout: 10_000 }
    )
    // A file from the fixture goes to the fixture's window, at the line asked for.
    await cli([`${path.join(folder, 'src', 'index.ts')}:3:5`])
    await page.waitForFunction(
      () =>
        document.querySelector('.tab.active .tab-name')?.textContent === 'index.ts' &&
        document.querySelector('.line-numbers.active-line-number')?.textContent === '3',
      null,
      { timeout: 10_000 }
    )
    const title = await cliPage.locator('.title-search').getAttribute('placeholder')
    if (title !== path.basename(cliDir)) throw new Error(`folder switched: ${title}`)
  })

  await step('creates a file that does not exist yet from the command line', async () => {
    await cli(['fresh-note.md'], { cwd: cliDir })
    await cliPage.waitForFunction(
      () => document.querySelector('.tab.active .tab-name')?.textContent === 'fresh-note.md',
      null,
      { timeout: 10_000 }
    )
    await cliPage.locator('.editor-group.active .monaco-editor .view-lines').click()
    await cliPage.keyboard.type('hello from the cli')
    await command(cliPage, 'save')
    const created = path.join(cliDir, 'fresh-note.md')
    // Wait for the text, not the file: it can exist for a moment before the
    // save has put anything in it.
    const written = () =>
      fs.existsSync(created) && fs.readFileSync(created, 'utf8').includes('hello from the cli')
    for (let i = 0; i < 40 && !written(); i++) await page.waitForTimeout(250)
    if (!written()) throw new Error('the new file was not written')
  })

  await step('reads standard input into an untitled buffer', async () => {
    const piped = await cli(['-'], { input: 'piped from stdin\n' })
    if (piped.code !== 0) throw new Error(`cli exited ${piped.code}: ${piped.stderr}`)
    // With no path to route by, the buffer opens in the focused window.
    await inAnyWindow(
      () =>
        document.querySelector('.tab.active .tab-name')?.textContent?.startsWith('Untitled') &&
        document.querySelector('.monaco-editor .view-lines')?.textContent?.includes('stdin'),
      10_000
    )
  })

  await step('--wait keeps the command running until the tab closes', async () => {
    const waiting = cli(['--wait', 'cli.txt'], { cwd: cliDir })
    await cliPage.waitForFunction(
      () => document.querySelector('.tab.active .tab-name')?.textContent === 'cli.txt',
      null,
      { timeout: 10_000 }
    )
    const early = await Promise.race([waiting, page.waitForTimeout(1_000).then(() => null)])
    if (early !== null) throw new Error(`--wait returned early with ${early.code}`)
    await command(cliPage, 'close-tab')
    const result = await Promise.race([
      waiting,
      page.waitForTimeout(10_000).then(() => ({ code: 'timeout' }))
    ])
    if (result.code !== 0) throw new Error(`--wait finished with ${result.code}`)
    fs.rmSync(cliDir, { recursive: true, force: true })
  })

  await step('renderer logged no errors', async () => {
    if (consoleErrors.length) throw new Error(consoleErrors.join(' | '))
  })
} finally {
  await app.close().catch(() => {})
  fs.rmSync(userData, { recursive: true, force: true })
}

if (failures.length) {
  console.log(`\n${failures.length} step(s) failed`)
  process.exit(1)
}
console.log('\nall steps passed')
