import { readFileSync } from 'fs'
import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import babel from '@rolldown/plugin-babel'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // The search worker is its own entry so main can spawn it by path.
        input: {
          index: resolve('src/main/index.ts'),
          searchWorker: resolve('src/main/searchWorker.ts'),
          // The `hypertext` command, run by the app binary in Node mode.
          cli: resolve('src/main/cli.ts')
        }
      }
    },
    define: {
      __APP_VERSION__: JSON.stringify(
        (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version
      )
    }
  },
  preload: {},
  renderer: {
    // electron-vite leaves the renderer unminified by default; Monaco alone is
    // 8.6 MB unminified versus 4.4 MB minified, and that is parse time at boot.
    // `true` is Vite's own minifier (Oxc), which also strips whitespace from
    // the Monaco workers; 'esbuild' left those at 11.3 MB against 9.5 MB.
    build: { minify: true },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    // The React Compiler memoizes components and callbacks automatically, so
    // App's state changes no longer re-render the whole tree. The lint rules
    // in eslint.config.mjs are the compiler's own, so lint-clean code compiles.
    // plugin-react 6 no longer runs Babel itself, so the compiler gets its own.
    plugins: [react(), babel({ presets: [reactCompilerPreset()] })]
  }
})
