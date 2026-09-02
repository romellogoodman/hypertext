// Performance probe against the built app (run `npm run build` first).
//
//   node scripts/perf.mjs boot            # 3 warm launches on the fixture: timings, heap, RSS
//   node scripts/perf.mjs folder <dir>    # open <dir>: tree, index ready, Cmd+P latency, search time
//   node scripts/perf.mjs profile         # CPU profile of renderer boot, top functions by self time
//
// Numbers are wall-clock from process launch unless noted. Keep runs on the
// same machine when comparing before and after a change.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const projectRoot = path.resolve(import.meta.dirname, '..')
const mode = process.argv[2] ?? 'boot'

function fixtureCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hypertext-perf-'))
  fs.cpSync(path.join(projectRoot, 'scripts', 'fixture'), dir, { recursive: true })
  try {
    const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
    git('init', '-q', '-b', 'main')
    git('add', '-A')
    git('-c', 'user.name=perf', '-c', 'user.email=perf@example.com', 'commit', '-qm', 'fixture')
  } catch {}
  return dir
}

async function launch(folder) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'hypertext-perf-ud-'))
  const t0 = Date.now()
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [...(process.env.CI ? ['--no-sandbox'] : []), projectRoot, folder],
    env: { ...process.env, HYPERTEXT_USER_DATA: userData, HYPERTEXT_AUTO_CONFIRM: '1' }
  })
  const page = await app.firstWindow()
  return { app, page, t0, cleanup: () => fs.rmSync(userData, { recursive: true, force: true }) }
}

const menu = (app, id) =>
  app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).click(), id)

async function memory(app, page) {
  const metrics = await app.evaluate(({ app }) =>
    app.getAppMetrics().map((m) => `${m.type} ${Math.round(m.memory.workingSetSize / 1024)} MB`)
  )
  const heap = await page.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 1048576))
  return { rendererHeapMB: heap, processes: metrics.join(', ') }
}

if (mode === 'boot') {
  const folder = fixtureCopy()
  const runs = []
  for (let i = 0; i < 3; i++) {
    const { app, page, t0, cleanup } = await launch(folder)
    await page.waitForSelector('.titlebar', { timeout: 30_000 })
    const reactMounted = Date.now() - t0
    await page.waitForSelector('.tree-list', { timeout: 30_000 })
    const tree = Date.now() - t0
    await page
      .locator('.node', { has: page.locator('.name', { hasText: /^src$/ }) })
      .first()
      .click()
    await page
      .locator('.node', { has: page.locator('.name', { hasText: /^index\.ts$/ }) })
      .first()
      .click()
    await page.waitForFunction(
      () =>
        new Set(
          [...document.querySelectorAll('.view-line span[class*="mtk"]')].map((s) => s.className)
        ).size >= 4,
      null,
      { timeout: 15_000 }
    )
    const highlighted = Date.now() - t0
    runs.push({ reactMounted, tree, highlighted, ...(await memory(app, page)) })
    await app.close()
    cleanup()
  }
  fs.rmSync(folder, { recursive: true, force: true })
  console.table(runs)
} else if (mode === 'folder') {
  const folder = path.resolve(process.argv[3] ?? projectRoot)
  const { app, page, t0, cleanup } = await launch(folder)
  await page.waitForSelector('.tree-list', { timeout: 120_000 })
  const tree = Date.now() - t0
  let indexReady = null
  for (let i = 0; i < 120 && indexReady === null; i++) {
    await menu(app, 'quick-open')
    await page.waitForSelector('.command-input', { timeout: 5_000 })
    await page.keyboard.type('a')
    const ok = await page
      .waitForFunction(
        () => document.querySelectorAll('.command-result:not(.muted)').length > 0,
        null,
        { timeout: 500 }
      )
      .then(
        () => true,
        () => false
      )
    if (ok) indexReady = Date.now() - t0
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
  }
  await menu(app, 'quick-open')
  await page.waitForSelector('.command-input', { timeout: 5_000 })
  const k0 = performance.now()
  await page.keyboard.type('index')
  await page.waitForFunction(() => document.querySelectorAll('.command-result').length > 0, null, {
    timeout: 10_000
  })
  const quickOpenMs = Math.round(performance.now() - k0)
  await page.keyboard.press('Escape')
  await menu(app, 'find-in-files')
  await page.waitForSelector('.search-input', { timeout: 5_000 })
  const s0 = performance.now()
  await page.locator('.search-input').fill('function')
  await page.waitForTimeout(400)
  await page.waitForFunction(
    () => {
      const text = document.querySelector('.search-status')?.textContent ?? ''
      return /results? in|No results/.test(text) && !/Searching/.test(text)
    },
    null,
    { timeout: 300_000 }
  )
  const searchMs = Math.round(performance.now() - s0)
  const searchStatus = await page.locator('.search-status').textContent()
  console.table([
    { folder, tree, indexReady, quickOpenMs, searchMs, searchStatus, ...(await memory(app, page)) }
  ])
  await app.close()
  cleanup()
} else if (mode === 'profile') {
  const folder = fixtureCopy()
  const { app, page, cleanup } = await launch(folder)
  await page.waitForSelector('.tree-list', { timeout: 30_000 })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
  await cdp.send('Profiler.start')
  const t0 = Date.now()
  await page.reload()
  await page.waitForSelector('.tree-list', { timeout: 30_000 })
  console.log('reload to tree:', Date.now() - t0, 'ms')
  const { profile } = await cdp.send('Profiler.stop')
  const nodeById = new Map(profile.nodes.map((n) => [n.id, n]))
  const counts = new Map()
  for (const id of profile.samples) counts.set(id, (counts.get(id) ?? 0) + 1)
  const interval = (profile.endTime - profile.startTime) / profile.samples.length / 1000
  const byFn = new Map()
  for (const [id, c] of counts) {
    const cf = nodeById.get(id).callFrame
    const key = `${(cf.url || '(anon)').split('/').pop()} :: ${cf.functionName || '(anon)'}`
    byFn.set(key, (byFn.get(key) ?? 0) + c * interval)
  }
  for (const [k, ms] of [...byFn].sort((a, b) => b[1] - a[1]).slice(0, 20))
    console.log(String(Math.round(ms)).padStart(6), 'ms', k)
  await app.close()
  cleanup()
  fs.rmSync(folder, { recursive: true, force: true })
}
