import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    // electron-vite leaves the renderer unminified by default; Monaco alone is
    // 8.6 MB unminified versus 4.4 MB minified, and that is parse time at boot.
    build: { minify: 'esbuild' },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react()]
  }
})
