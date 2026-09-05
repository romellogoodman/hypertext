// Renders build/icon.svg into every icon file the app needs, and
// build/icon-dev.svg into the PNG development runs show in the Dock. macOS
// only: it rasterizes with Electron itself (via Playwright), resizes with
// `sips`, and builds the .icns with `iconutil`. The .ico is packed by hand
// from PNGs.
//
//   node scripts/make-icons.mjs
//
// Outputs: build/icon.png (1024), build/icon.icns, build/icon.ico,
// resources/icon.png (512), resources/icon-dev.png (512).
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

const require = createRequire(import.meta.url)
const root = path.resolve(import.meta.dirname, '..')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hypertext-icons-'))

// A throwaway Electron main script: one transparent, frameless 512x512 window
// showing an SVG. With device scale factor 2 the screenshot is 1024x1024.
const mainScript = path.join(work, 'main.cjs')
fs.writeFileSync(
  mainScript,
  `const { app, BrowserWindow } = require('electron')
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 512, height: 512, useContentSize: true, transparent: true, frame: false, hasShadow: false, resizable: false })
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(process.env.ICON_HTML))
})`
)

async function rasterize(svgFile, target) {
  const svg = fs.readFileSync(svgFile, 'utf8')
  const html = `<!doctype html><html><body style="margin:0;background:transparent">${svg.replace(
    '<svg ',
    '<svg style="display:block;width:512px;height:512px" '
  )}</body></html>`
  const app = await electron.launch({
    executablePath: require('electron'),
    args: ['--force-device-scale-factor=2', mainScript],
    env: { ...process.env, ICON_HTML: html }
  })
  const page = await app.firstWindow()
  await page.waitForSelector('svg')
  await page.screenshot({ path: target, omitBackground: true })
  await app.close()
  return target
}

function resize(source, size, target) {
  execFileSync('sips', ['-z', String(size), String(size), source, '--out', target], {
    stdio: 'ignore'
  })
  return target
}

const master = await rasterize(path.join(root, 'build', 'icon.svg'), path.join(work, 'icon-1024.png'))

// PNG (electron-builder converts this for platforms without a native file).
fs.copyFileSync(master, path.join(root, 'build', 'icon.png'))
resize(master, 512, path.join(root, 'resources', 'icon.png'))

// ICNS via iconutil.
const iconset = path.join(work, 'icon.iconset')
fs.mkdirSync(iconset)
for (const size of [16, 32, 128, 256, 512]) {
  resize(master, size, path.join(iconset, `icon_${size}x${size}.png`))
  resize(master, size * 2, path.join(iconset, `icon_${size}x${size}@2x.png`))
}
execFileSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(root, 'build', 'icon.icns')])

// ICO: a directory of PNG-compressed entries, which Windows Vista+ reads.
const icoSizes = [16, 24, 32, 48, 64, 128, 256]
const pngs = icoSizes.map((size) => ({
  size,
  data: fs.readFileSync(resize(master, size, path.join(work, `ico-${size}.png`)))
}))
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(pngs.length, 4)
let offset = 6 + 16 * pngs.length
const entries = pngs.map(({ size, data }) => {
  const entry = Buffer.alloc(16)
  entry.writeUInt8(size >= 256 ? 0 : size, 0)
  entry.writeUInt8(size >= 256 ? 0 : size, 1)
  entry.writeUInt16LE(1, 4) // color planes
  entry.writeUInt16LE(32, 6) // bits per pixel
  entry.writeUInt32LE(data.length, 8)
  entry.writeUInt32LE(offset, 12)
  offset += data.length
  return entry
})
fs.writeFileSync(
  path.join(root, 'build', 'icon.ico'),
  Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)])
)

// The development icon only ever reaches the Dock (and the Linux window
// icon) through app code, so one PNG is enough.
const dev = await rasterize(path.join(root, 'build', 'icon-dev.svg'), path.join(work, 'icon-dev-1024.png'))
resize(dev, 512, path.join(root, 'resources', 'icon-dev.png'))

fs.rmSync(work, { recursive: true, force: true })
console.log(
  'wrote build/icon.png, build/icon.icns, build/icon.ico, resources/icon.png, resources/icon-dev.png'
)
