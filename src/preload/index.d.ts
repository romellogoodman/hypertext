import type { HypertextApi } from '../shared/types'

declare global {
  interface Window {
    api: HypertextApi
  }
}

export {}
