import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// GitHub Pages: served from /magazine-maker/, build output goes to docs/
export default defineConfig({
  plugins: [react()],
  base: '/magazine-maker/',
  build: { outDir: 'docs' },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
