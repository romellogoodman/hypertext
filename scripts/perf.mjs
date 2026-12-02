// Performance probe against the built app (run `npm run build` first).
//
//   node scripts/perf.mjs boot            # 3 warm launches on the fixture: timings, heap, RSS
//   node scripts/perf.mjs folder <dir>    # open <dir>: tree, index ready, Cmd+P latency, search time
//   node scripts/perf.mjs profile         # CPU profile of renderer boot, top functions by self time
//   node scripts/perf.mjs counts [runs]   # deterministic counts (below), 5 runs, flags any that vary
//   node scripts/perf.mjs check [--update] # one counts run against perf-baseline.json (npm run perf:check)
//
// boot, folder and profile are wall-clock from process launch unless noted.
// Keep runs on the same machine when comparing before and after a change.
//
// counts and check measure things that come out the same on every run, so
// they can gate a change where timings cannot: each is compared against
// perf-baseline.json, which only ever goes down. See agent_docs/testing.md.
//
// Windows are shown without taking focus (scripts/perf-no-focus.cjs), so a
// run can go on while you work in another app.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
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

async function launch(folder, env = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'hypertext-perf-ud-'))
  const t0 = Date.now()
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [
      ...(process.env.CI ? ['--no-sandbox'] : []),
      '-r',
      path.join(projectRoot, 'scripts', 'perf-no-focus.cjs'),
      projectRoot,
      folder
    ],
    env: { ...process.env, HYPERTEXT_USER_DATA: userData, HYPERTEXT_AUTO_CONFIRM: '1', ...env }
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

// Counts: work the app does, measured so that it comes out the same on every
// run. Each name below is a key in perf-baseline.json.
//
//   bootFunctions       renderer functions that ran at least once, reload to settled window
//   bootCommits         React commits over the same stretch
//   openCommits         React commits opening src/index.ts until Shiki has highlighted it
//   typingCommits       React commits for 20 keystrokes into the clean buffer
//   typingMutations     DOM mutation records for those keystrokes
//   typingStyleRecalcs  style recalculations for those keystrokes (Performance.getMetrics)
//   typingLayouts       layouts for those keystrokes
//   loadedBytes         size on disk of the out/renderer files the window loaded
//   rendererBytes       size on disk of everything in out/renderer
//
// Tried and left out because they differ from run to run: style recalcs,
// layouts, DOM mutations, and functions run while opening the file (the
// highlight lands in a different frame each time); functions run and call
// totals while typing (Monaco's timers); boot call totals; DOM node and
// listener counts (they include garbage not yet collected).

const rendererDir = path.join(projectRoot, 'out', 'renderer')
const typingKeys = ['Enter', ...'// nineteen keys ok']

// Stands in for React DevTools. react-dom reports every commit to this hook,
// production builds included, if it exists before react-dom loads.
const commitHook = `window.__perfCommits = 0
window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
  supportsFiber: true,
  renderers: new Map(),
  inject(renderer) {
    this.renderers.set(this.renderers.size + 1, renderer)
    return this.renderers.size
  },
  onCommitFiberRoot() {
    window.__perfCommits++
  },
  onCommitFiberUnmount() {},
  onPostCommitFiberRoot() {},
  checkDCE() {}
}
// The window can open under the real pointer, and a mousemove over it runs
// React's and Monaco's mouse handlers: about 25 more boot functions on the
// runs where it happens. The counts use the keyboard only, so drop them all.
for (const type of ['mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave',
  'pointermove', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave', 'pointerrawupdate'])
  window.addEventListener(type, (event) => event.stopImmediatePropagation(), true)`

/** Wait for two animation frames, so whatever the last input queued has painted. */
const frames = (page) =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  )

/** Let timers and IPC replies land, then finish the frame they cause. */
async function settle(page, ms) {
  await page.waitForTimeout(ms)
  await frames(page)
}

function bytesIn(dir) {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .reduce((sum, entry) => sum + fs.statSync(path.join(entry.parentPath, entry.name)).size, 0)
}

/** One launch on `folder` (a fixture copy); resolves to { metric: value }. */
async function measureCounts(folder) {
  const { app, page, cleanup } = await launch(folder, {
    HYPERTEXT_OPEN_FILE_PATH: path.join(folder, 'src', 'index.ts')
  })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  try {
    await page.waitForSelector('.tree-list', { timeout: 30_000 })
    const cdp = await page.context().newCDPSession(page)
    const loaded = new Set()
    cdp.on('Network.requestWillBeSent', ({ request }) => {
      if (request.url.startsWith('file:')) loaded.add(fileURLToPath(request.url))
    })
    await cdp.send('Network.enable')
    await cdp.send('Performance.enable')
    await cdp.send('Page.enable')
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: commitHook })
    const counters = async () =>
      Object.fromEntries(
        (await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value])
      )
    const commits = () => page.evaluate(() => window.__perfCommits)

    // Boot is a reload, so the hook and coverage are in place before the
    // first script runs. Main already has the folder open, which a cold
    // launch does not. The renderer runs at a twelfth of its speed here: whether
    // git and tree replies from main beat its own startup decides a few of
    // Monaco's option-change handlers and one React commit, and at full
    // speed that race goes both ways on a fast machine. Slowed down, main
    // always wins. 4x was enough on an idle machine but not a busy one,
    // where main is slowed too.
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 12 })
    await page.reload()
    await page.waitForSelector('.tree-list', { timeout: 30_000 })
    await settle(page, 1500)
    const { result } = await cdp.send('Profiler.takePreciseCoverage')
    await cdp.send('Profiler.stopPreciseCoverage')
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    const rendererUrl = pathToFileURL(rendererDir).href
    const bootFunctions = result
      .filter((script) => script.url.startsWith(rendererUrl))
      .flatMap((script) => script.functions)
      .filter((fn) => fn.ranges[0].count > 0).length
    if (process.env.PERF_DUMP) {
      const names = result
        .filter((script) => script.url.startsWith(rendererUrl))
        .flatMap((script) =>
          script.functions
            .filter((fn) => fn.ranges[0].count > 0)
            .map(
              (fn) => `${path.basename(script.url)}:${fn.ranges[0].startOffset}:${fn.functionName}`
            )
        )
      fs.writeFileSync(`${process.env.PERF_DUMP}.${Date.now()}.txt`, names.sort().join('\n'))
    }
    const bootCommits = await commits()

    // Open src/index.ts through the Open File command, keyboard and mouse
    // untouched, and wait for Shiki's colors.
    await page.evaluate(() => (window.__perfCommits = 0))
    const win = await app.browserWindow(page)
    await win.evaluate((browserWindow) =>
      browserWindow.webContents.send('menu-action', 'open-file')
    )
    await page.waitForFunction(
      () =>
        new Set(
          [...document.querySelectorAll('.view-line span[class*="mtk"]')].map((s) => s.className)
        ).size >= 4,
      null,
      { timeout: 15_000 }
    )
    await settle(page, 1000)
    const openCommits = await commits()

    // Type 20 keys at the end of line 1, two frames apart so each paints
    // alone. The window closes on the last frame, before Monaco's cursor
    // animation starts, which a longer wait would count.
    await page.waitForFunction(() => document.activeElement?.closest('.monaco-editor'))
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
    await page.keyboard.press('End')
    await settle(page, 1000)
    await page.evaluate(() => {
      window.__perfCommits = 0
      window.__perfMutations = 0
      window.__perfObserver = new MutationObserver((records) => {
        window.__perfMutations += records.length
      })
      window.__perfObserver.observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true
      })
    })
    const before = await counters()
    for (const key of typingKeys) {
      await page.keyboard.press(key)
      await frames(page)
    }
    const after = await counters()
    const typingMutations = await page.evaluate(() => {
      window.__perfMutations += window.__perfObserver.takeRecords().length
      window.__perfObserver.disconnect()
      return window.__perfMutations
    })
    const typingCommits = await commits()
    const text = (await page.locator('.monaco-editor .view-lines').innerText()).replace(/ /g, ' ')
    if (!text.includes(typingKeys.slice(1).join('')))
      throw new Error('the keystrokes did not reach the editor')
    if (errors.length) throw new Error(`renderer error: ${errors.join('; ')}`)

    return {
      bootFunctions,
      bootCommits,
      openCommits,
      typingCommits,
      typingMutations,
      typingStyleRecalcs: after.RecalcStyleCount - before.RecalcStyleCount,
      typingLayouts: after.LayoutCount - before.LayoutCount,
      loadedBytes: [...loaded]
        .filter((file) => file.startsWith(rendererDir + path.sep))
        .reduce((sum, file) => sum + fs.statSync(file).size, 0),
      rendererBytes: bytesIn(rendererDir)
    }
  } finally {
    await app.close()
    cleanup()
  }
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
} else if (mode === 'counts') {
  // Several runs side by side, to see which counts hold still.
  const folder = fixtureCopy()
  const rows = []
  for (let i = 0; i < Number(process.argv[3] ?? 5); i++) rows.push(await measureCounts(folder))
  fs.rmSync(folder, { recursive: true, force: true })
  console.table(rows)
  for (const name of Object.keys(rows[0])) {
    const values = rows.map((row) => row[name])
    const low = Math.min(...values)
    const high = Math.max(...values)
    if (low !== high) console.log(`${name} varied: ${low} to ${high}`)
  }
} else if (mode === 'check') {
  // The ratchet. A count above its baseline (plus tolerance, where the
  // baseline gives one) fails; a count below it becomes the new baseline.
  // --update takes every value as measured, for a deliberate increase.
  const baselineFile = path.join(projectRoot, 'perf-baseline.json')
  const update = process.argv.includes('--update')
  if (!fs.existsSync(path.join(rendererDir, 'index.html'))) {
    console.log('perf:check: no build in out/renderer. Run `npm run build` first.')
    process.exit(1)
  }
  const baseline = fs.existsSync(baselineFile)
    ? JSON.parse(fs.readFileSync(baselineFile, 'utf8'))
    : {}
  const folder = fixtureCopy()
  let now = await measureCounts(folder)
  const against = (compare) =>
    Object.keys(now).filter((name) => baseline[name] && compare(now[name], baseline[name]))
  if (update) {
    // The middle of three, so neither a busy run nor a lucky one is written down.
    const runs = [now, await measureCounts(folder), await measureCounts(folder)]
    now = Object.fromEntries(
      Object.keys(now).map((name) => [name, runs.map((run) => run[name]).sort((a, b) => a - b)[1]])
    )
  } else {
    // Noise mostly adds work (a timer or reply landing inside a window on a
    // busy machine), so a count that reads high gets up to two more runs and
    // the lowest reading of each count stands.
    const high = () => against((value, base) => value > base.value + (base.tolerance ?? 0))
    for (let extra = 0; extra < 2 && high().length > 0; extra++) {
      console.log('perf:check: a count read high, measuring again.')
      const again = await measureCounts(folder)
      for (const name of Object.keys(now)) now[name] = Math.min(now[name], again[name])
    }
    // A count that reads low has to do it twice before the baseline moves:
    // now and then main's replies land in one React batch and a run does
    // less, and a baseline lowered to that fails every ordinary run after.
    const low = against((value, base) => value < base.value)
    if (low.length > 0 && high().length === 0) {
      console.log('perf:check: a count read low, measuring again to confirm.')
      const again = await measureCounts(folder)
      for (const name of low) now[name] = Math.max(now[name], again[name])
    }
  }
  fs.rmSync(folder, { recursive: true, force: true })

  const names = [...new Set([...Object.keys(baseline), ...Object.keys(now)])]
  const worse = []
  const better = []
  const unmatched = []
  const rows = names.map((name) => {
    const base = baseline[name]
    const value = now[name]
    let verdict = 'same'
    if (base === undefined || value === undefined) {
      verdict = base === undefined ? 'not in baseline' : 'no longer measured'
      unmatched.push(name)
    } else if (value > base.value + (base.tolerance ?? 0)) {
      verdict = 'UP'
      worse.push(name)
    } else if (value < base.value) {
      verdict = 'down'
      better.push(name)
    } else if (value !== base.value) verdict = 'within tolerance'
    return {
      metric: name,
      baseline: base?.value ?? '',
      now: value ?? '',
      tolerance: base?.tolerance ?? '',
      verdict
    }
  })
  console.table(rows)

  // One metric per line, the way prettier would leave it.
  const write = (next) => {
    const lines = Object.entries(next).map(
      ([name, { value, tolerance }]) =>
        `  "${name}": { "value": ${value}${tolerance === undefined ? '' : `, "tolerance": ${tolerance}`} }`
    )
    fs.writeFileSync(baselineFile, `{\n${lines.join(',\n')}\n}\n`)
  }
  const describe = (list) =>
    list.map((name) => `${name} ${baseline[name].value} -> ${now[name]}`).join(', ')
  if (update) {
    // Tolerances are kept; a new metric starts without one.
    write(
      Object.fromEntries(
        Object.entries(now).map(([name, value]) => [
          name,
          { value, tolerance: baseline[name]?.tolerance }
        ])
      )
    )
    console.log('perf:check: baseline rewritten with these values (--update).')
  } else if (worse.length || unmatched.length) {
    if (worse.length) console.log(`perf:check FAILED, went up: ${describe(worse)}`)
    if (unmatched.length)
      console.log(`perf:check FAILED, baseline and counts disagree on: ${unmatched.join(', ')}`)
    console.log('If the change is deliberate, accept it with `npm run perf:check -- --update`.')
    process.exit(1)
  } else if (better.length) {
    console.log(`perf:check: baseline lowered: ${describe(better)}`)
    for (const name of better) baseline[name].value = now[name]
    write(baseline)
    console.log('Commit perf-baseline.json along with the change that earned it.')
  } else console.log(`perf:check: all ${names.length} counts at or under baseline.`)
}
