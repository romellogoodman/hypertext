// Logging from the main process must never throw. A Dock-launched app has no
// terminal, so a write to stdout/stderr can fail with EPIPE, and an uncaught
// exception there shows Electron's crash dialog for what was only a log line.
for (const stream of [process.stdout, process.stderr]) {
  stream?.on('error', () => {})
}

export function log(message: string, detail?: unknown): void {
  try {
    if (detail === undefined) console.error(message)
    else console.error(message, detail instanceof Error ? detail.message : detail)
  } catch {
    // Nothing sensible to do if even that fails.
  }
}
