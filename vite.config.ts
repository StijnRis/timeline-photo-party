/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

// Unique id per build. The app compares it with /version.json (fetched uncached)
// so a stale, browser-cached index.html can detect it is outdated and reload.
const buildId = String(Date.now())

function versionFile(): Plugin {
  return {
    name: 'version-file',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: buildId }) })
    },
  }
}

// Relative base so the build works on GitHub Pages under /timeline-photo-party/
export default defineConfig({
  base: './',
  plugins: [svelte(), versionFile()],
  define: { __BUILD_ID__: JSON.stringify(buildId) },
  build: { chunkSizeWarningLimit: 4000 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
