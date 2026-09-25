// Loaded into the main process by scripts/perf.mjs (`-r` before the app path)
// so the windows it launches never take focus from whatever you are working
// in. Playwright drives the page over CDP, which needs no OS focus.
const { app, BrowserWindow } = require('electron')

// main reads the folder from the first positional argument after the app
// path; take `-r <this file>` back out so it still finds it.
const index = process.argv.indexOf(__filename)
if (index > 0 && process.argv[index - 1] === '-r') process.argv.splice(index - 1, 2)

// A window that never comes forward can sit behind others, and Chromium
// throttles an occluded window's timers and frames. Playwright sets the same
// switches when it launches Electron without an executablePath.
for (const name of [
  'disable-backgrounding-occluded-windows',
  'disable-renderer-backgrounding',
  'disable-background-timer-throttling'
])
  app.commandLine.appendSwitch(name)

BrowserWindow.prototype.show = function () {
  this.showInactive()
}
BrowserWindow.prototype.focus = function () {}
app.focus = function () {}
