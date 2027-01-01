import type { LatLon } from './types'

/**
 * The town a photo was taken in, from OpenStreetMap's free Nominatim service. Its rules: at most one
 * request per second, and keep the answers.
 */
const GAP_MS = 1100
const RETRY_MS = 60_000
const cache = new Map<string, Promise<string>>()
let queue: Promise<unknown> = Promise.resolve()

async function ask({ lat, lon }: LatLon): Promise<string> {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=en&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const a = ((await res.json()) as { address?: Record<string, string> }).address
  const town = a && (a.city ?? a.town ?? a.village ?? a.municipality ?? a.county ?? a.state)
  return [town, a?.country].filter(Boolean).join(', ') || 'Out in the middle of nowhere'
}

/** "Utrecht, Netherlands", or why it could not be looked up. Never rejects. */
export function placeName(gps: LatLon): Promise<string> {
  const key = `${gps.lat.toFixed(4)},${gps.lon.toFixed(4)}`
  let hit = cache.get(key)
  if (!hit) {
    const answer = queue.then(() => ask(gps))
    queue = answer.catch(() => {}).then(() => new Promise((r) => setTimeout(r, GAP_MS)))
    hit = answer.catch((e) => {
      setTimeout(() => cache.delete(key), RETRY_MS)
      return `Place unknown: the lookup failed (${e?.message?.startsWith('HTTP') ? e.message : (e?.name ?? 'Error')})`
    })
    cache.set(key, hit)
  }
  return hit
}
