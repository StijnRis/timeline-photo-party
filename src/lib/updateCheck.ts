declare const __BUILD_ID__: string

/**
 * GitHub Pages lets browsers cache index.html for ~10 minutes, so after a deploy
 * a normal refresh can still serve the old build. On startup we fetch version.json
 * uncached; if it differs from this build, reload once with a cache-busting query.
 */
export async function reloadIfOutdated(): Promise<void> {
  if (import.meta.env.DEV) return
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return
    const { id } = (await res.json()) as { id: string }
    if (!id || id === __BUILD_ID__) return
    const url = new URL(location.href)
    if (url.searchParams.get('v') === id) return // already tried, avoid reload loops
    url.searchParams.set('v', id)
    location.replace(url.toString())
  } catch {
    // offline or no version file: keep running the current build
  }
}
