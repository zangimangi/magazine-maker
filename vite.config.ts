import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// GitHub Pages: served from /magazine-maker/, build output goes to docs/
export default defineConfig({
  plugins: [react()],
  base: '/magazine-maker/',
  // Inline the harfbuzz subsetting wasm as a base64 data URL: the GitHub
  // snapshot push used for this repo carries UTF-8 text only, so the wasm
  // must ship inside a JS chunk instead of as a binary asset file.
  build: { outDir: 'docs', assetsInlineLimit: (filePath: string) => filePath.endsWith('.wasm') },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
