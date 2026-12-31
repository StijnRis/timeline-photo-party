/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { readFileSync } from 'node:fs'

// Unique id per build. It names the service worker's cache, so every deploy replaces the old files.
const buildId = String(Date.now())

/**
 * version.json: builds from before the service worker compared it with their own id to notice a stale,
 * browser-cached index.html. Keep publishing it so those old tabs still update.
 * sw.js: src/sw.js with this build's id and the list of files to precache (face models and the
 * face engine are fetched on first use instead of up front).
 */
function pwaFiles(): Plugin {
  return {
    name: 'pwa-files',
    generateBundle(_, bundle) {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: buildId }) })
      const files = [
        ...Object.keys(bundle).filter((f) => !/human\.esm|famous/.test(f)),
        'manifest.webmanifest',
        'favicon.svg',
        'icon-192.png',
        'apple-touch-icon.png',
      ]
      const sw = readFileSync('src/sw.js', 'utf8').replace('__BUILD_ID__', buildId).replace('__PRECACHE__', JSON.stringify(files))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw })
    },
  }
}

// Relative base so the build works on GitHub Pages under /timeline-photo-party/
export default defineConfig({
  base: './',
  define: { __BUILD_TIME__: buildId },
  plugins: [svelte(), pwaFiles()],
  build: { chunkSizeWarningLimit: 4000 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: { provider: 'v8', include: ['src/lib/**'], exclude: ['src/lib/**/*.test.ts', 'src/lib/testkit.ts'], reporter: ['text-summary', 'text', 'lcov'] },
  },
})
