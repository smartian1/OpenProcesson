// Compatibility entry for installations launched directly with Node.
import { existsSync } from 'node:fs'
import { build } from 'vite'
import { tsImport } from 'tsx/esm/api'
if (!existsSync('dist/index.html'))
  await build({ root: 'ui', build: { outDir: '../dist', emptyOutDir: true } })
await tsImport('./server/index.ts', import.meta.url)
