// Two or three letter badges for the file tree, in the spirit of VS Code's
// "TS" and "JS" labels. No icon assets: a label and a color per file type.

export interface Badge {
  label: string
  color: string
}

const BLUE = '#4d9cf0'
const YELLOW = '#e8c545'
const ORANGE = '#e8803a'
const PINK = '#f06292'
const GREEN = '#6cc070'
const PURPLE = '#b088f0'
const TEAL = '#3fc1c9'
const RED = '#f0625d'

const BY_EXTENSION: Record<string, Badge> = {
  ts: { label: 'TS', color: BLUE },
  mts: { label: 'TS', color: BLUE },
  cts: { label: 'TS', color: BLUE },
  tsx: { label: 'TS', color: BLUE },
  js: { label: 'JS', color: YELLOW },
  mjs: { label: 'JS', color: YELLOW },
  cjs: { label: 'JS', color: YELLOW },
  jsx: { label: 'JS', color: YELLOW },
  json: { label: '{ }', color: YELLOW },
  jsonc: { label: '{ }', color: YELLOW },
  json5: { label: '{ }', color: YELLOW },
  md: { label: 'MD', color: BLUE },
  mdx: { label: 'MD', color: BLUE },
  markdown: { label: 'MD', color: BLUE },
  css: { label: '#', color: BLUE },
  scss: { label: '#', color: PINK },
  sass: { label: '#', color: PINK },
  less: { label: '#', color: BLUE },
  html: { label: '<>', color: ORANGE },
  htm: { label: '<>', color: ORANGE },
  xml: { label: '<>', color: ORANGE },
  svg: { label: 'SVG', color: YELLOW },
  png: { label: 'IMG', color: PURPLE },
  jpg: { label: 'IMG', color: PURPLE },
  jpeg: { label: 'IMG', color: PURPLE },
  gif: { label: 'IMG', color: PURPLE },
  webp: { label: 'IMG', color: PURPLE },
  ico: { label: 'IMG', color: PURPLE },
  icns: { label: 'IMG', color: PURPLE },
  pdf: { label: 'PDF', color: RED },
  py: { label: 'PY', color: BLUE },
  rb: { label: 'RB', color: RED },
  go: { label: 'GO', color: TEAL },
  rs: { label: 'RS', color: ORANGE },
  java: { label: 'JV', color: ORANGE },
  kt: { label: 'KT', color: PURPLE },
  swift: { label: 'SW', color: ORANGE },
  c: { label: 'C', color: BLUE },
  h: { label: 'H', color: PURPLE },
  cpp: { label: 'C++', color: PINK },
  cc: { label: 'C++', color: PINK },
  hpp: { label: 'H', color: PURPLE },
  cs: { label: 'C#', color: PURPLE },
  php: { label: 'PHP', color: PURPLE },
  lua: { label: 'LUA', color: BLUE },
  sql: { label: 'SQL', color: ORANGE },
  sh: { label: '$', color: GREEN },
  bash: { label: '$', color: GREEN },
  zsh: { label: '$', color: GREEN },
  yml: { label: 'YML', color: PURPLE },
  yaml: { label: 'YML', color: PURPLE },
  toml: { label: 'TML', color: ORANGE },
  ini: { label: 'INI', color: TEAL },
  env: { label: 'ENV', color: YELLOW },
  vue: { label: 'V', color: GREEN },
  svelte: { label: 'S', color: ORANGE },
  graphql: { label: 'GQL', color: PINK },
  gql: { label: 'GQL', color: PINK },
  txt: { label: 'TXT', color: TEAL },
  lock: { label: 'LCK', color: TEAL },
  plist: { label: '<>', color: ORANGE },
  bin: { label: 'BIN', color: TEAL }
}

const BY_NAME: Record<string, Badge> = {
  dockerfile: { label: 'DK', color: BLUE },
  makefile: { label: 'MK', color: ORANGE },
  license: { label: 'LIC', color: YELLOW },
  '.gitignore': { label: 'GIT', color: ORANGE },
  '.gitattributes': { label: 'GIT', color: ORANGE },
  '.editorconfig': { label: 'CFG', color: TEAL },
  '.prettierrc': { label: 'CFG', color: TEAL },
  '.prettierignore': { label: 'CFG', color: TEAL },
  '.npmrc': { label: 'CFG', color: TEAL },
  '.nvmrc': { label: 'CFG', color: TEAL }
}

export function badgeFor(fileName: string): Badge | null {
  const lower = fileName.toLowerCase()
  if (BY_NAME[lower]) return BY_NAME[lower]
  if (lower.startsWith('.env')) return BY_EXTENSION.env
  const dot = lower.lastIndexOf('.')
  if (dot <= 0) return null
  return BY_EXTENSION[lower.slice(dot + 1)] ?? null
}
