/**
 * Smart photo selection. Pure functions so they run on a phone (before upload)
 * and on the presenter (for the USB library) and can be unit tested.
 */

import type { LatLon } from './types'

export interface Candidate {
  id: string
  date: number | null
  /** where it was taken, when known */
  gps?: LatLon | null
  /** 16 hex chars, 64 bit difference hash */
  hash: string
  /** variance of laplacian, higher = sharper */
  sharp: number
  w: number
  h: number
  /** ids of people recognised in the photo (may be empty) */
  people: string[]
  /** who shared it (a player id, or 'library'); used to keep contributions balanced */
  owner?: string
}

export interface SelectOptions {
  count: number
  minPixels?: number
  minSharp?: number
  dupDistance?: number
  /** guarantee at least this many photos per person where available */
  minPerPerson?: number
  /** people that should be covered */
  people?: string[]
  rng?: () => number
  /** cap on photos taken from any one owner so one person with 3000 photos doesn't dominate */
  maxPerOwner?: number
}

export function hamming(a: string, b: string): number {
  let d = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16)
    while (x) {
      d += x & 1
      x >>= 1
    }
  }
  return d
}

/** Places further apart than this all count as equally "somewhere else". */
const FAR_M = 50_000
/** Scale of "the same spot": a house and its neighbour are already different places. */
const NEAR_M = 100

/**
 * Pick `count` items that are spread over time and over places (farthest-point sampling).
 * Each pick is the item furthest from everything chosen so far, where the distance is
 * the time gap relative to the whole date range plus a place gap that is logarithmic
 * (500 m already differs from home, 5 km more so) and saturates at FAR_M, so Japan and
 * France are both just "another place". The spread adapts to whatever range there is.
 * `seed` are items that are already chosen. The result is in pick order, so any prefix
 * is spread out too.
 */
export function spreadSample<T extends { date: number | null; gps?: LatLon | null }>(
  items: T[],
  count: number,
  rng: () => number = Math.random,
  seed: T[] = [],
): T[] {
  const n = items.length
  if (count <= 0 || !n) return []
  if (n <= count) return items.slice()
  const all = [...items, ...seed]
  let lo = Infinity
  let hi = -Infinity
  for (const c of all) {
    const d = c.date as number
    if (d < lo) lo = d
    if (d > hi) hi = d
  }
  const range = Math.max(1, hi - lo)
  const rad = Math.PI / 180
  const t = new Float64Array(all.length)
  const lat = new Float64Array(all.length)
  const lon = new Float64Array(all.length)
  const cosLat = new Float64Array(all.length)
  const has = new Uint8Array(all.length)
  all.forEach((c, i) => {
    t[i] = ((c.date as number) - lo) / range
    if (c.gps) {
      has[i] = 1
      lat[i] = c.gps.lat * rad
      lon[i] = c.gps.lon * rad
      cosLat[i] = Math.cos(lat[i])
    }
  })
  const norm = Math.log1p(FAR_M / NEAR_M)
  const dist = (i: number, j: number) => {
    let d = Math.abs(t[i] - t[j])
    if (has[i] && has[j]) {
      const h = Math.sin((lat[j] - lat[i]) / 2) ** 2 + cosLat[i] * cosLat[j] * Math.sin((lon[j] - lon[i]) / 2) ** 2
      const m = 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)))
      d += Math.min(1, Math.log1p(m / NEAR_M) / norm)
    }
    return d
  }
  const minD = new Float64Array(n).fill(Infinity)
  const taken = new Uint8Array(n)
  const out: T[] = []
  const absorb = (j: number) => {
    for (let i = 0; i < n; i++) if (!taken[i]) minD[i] = Math.min(minD[i], dist(i, j))
  }
  for (let s = 0; s < seed.length; s++) absorb(n + s)
  while (out.length < count) {
    let best = -1
    let bestKey = -1
    for (let i = 0; i < n; i++) {
      if (taken[i]) continue
      // a little noise so equally good picks (and runs of one trip) vary between games
      const key = (Number.isFinite(minD[i]) ? minD[i] : 1e9) * (0.7 + 0.6 * rng()) + rng() * 1e-9
      if (key > bestKey) {
        bestKey = key
        best = i
      }
    }
    if (best < 0) break
    taken[best] = 1
    out.push(items[best])
    absorb(best)
  }
  return out
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** Drop undated, tiny, blurry and near-duplicate photos. */
export function filterCandidates(items: Candidate[], o: SelectOptions): Candidate[] {
  const minPixels = o.minPixels ?? 300_000
  const minSharp = o.minSharp ?? 6
  const dup = o.dupDistance ?? 6
  const ok = items.filter((c) => c.date != null && c.w * c.h >= minPixels && c.sharp >= minSharp)
  // keep the sharpest of each near-duplicate group (hashes as two 32-bit ints for speed)
  const parts = new Map<string, [number, number]>()
  const split = (h: string): [number, number] => {
    let v = parts.get(h)
    if (!v) {
      v = [parseInt(h.slice(0, 8) || '0', 16) | 0, parseInt(h.slice(8, 16) || '0', 16) | 0]
      parts.set(h, v)
    }
    return v
  }
  const pop = (x: number) => {
    x -= (x >>> 1) & 0x55555555
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
    return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
  }
  const dist = (a: string, b: string) => {
    const x = split(a)
    const y = split(b)
    return pop(x[0] ^ y[0]) + pop(x[1] ^ y[1])
  }
  const bySharp = ok.slice().sort((a, b) => b.sharp - a.sharp)
  const kept: Candidate[] = []
  for (const c of bySharp) {
    const isDup = kept.some((k) => {
      const d = dist(k.hash, c.hash)
      // burst shots: taken within 5 seconds and visually similar-ish
      return d <= dup || (d <= dup * 3 && Math.abs((k.date as number) - (c.date as number)) < 5000)
    })
    if (!isDup) kept.push(c)
  }
  return kept
}

/**
 * Pick `count` photos:
 *  1. guarantee a minimum per known person,
 *  2. fill by round-robin over months so no single trip dominates.
 */
export function selectPhotos(items: Candidate[], o: SelectOptions): Candidate[] {
  const rng = o.rng ?? Math.random
  let pool = filterCandidates(items, o)
  if (pool.length <= o.count) return pool
  if (o.maxPerOwner) {
    // only trim when there is more than we need, so small contributors are never cut
    const seen = new Map<string, number>()
    const trimmed = shuffle(pool, rng).filter((c) => {
      const k = c.owner ?? ''
      const n = (seen.get(k) ?? 0) + 1
      seen.set(k, n)
      return n <= (o.maxPerOwner as number)
    })
    if (trimmed.length >= o.count) pool = trimmed
  }

  const chosen = new Map<string, Candidate>()
  const people = o.people ?? []
  const minPer = o.minPerPerson ?? Math.max(1, Math.floor(o.count / Math.max(people.length * 2, 1)))

  // 1. people coverage, spread over time and place for each person
  for (const pid of shuffle(people, rng)) {
    const mine = pool.filter((c) => c.people.includes(pid) && !chosen.has(c.id))
    const have = [...chosen.values()].filter((c) => c.people.includes(pid))
    const want = Math.min(minPer - have.length, o.count - chosen.size)
    if (want <= 0) continue
    for (const c of spreadSample(mine, want, rng, have)) chosen.set(c.id, c)
  }

  // 2. fill the rest, spread over time and place
  const rest = pool.filter((c) => !chosen.has(c.id))
  for (const c of spreadSample(rest, o.count - chosen.size, rng, [...chosen.values()])) chosen.set(c.id, c)
  return [...chosen.values()]
}

/**
 * Which players appear in a photo, given its face embeddings. A face belongs to the one
 * player it resembles most (if that is above the threshold), so two lookalike players
 * are not both credited for the same face.
 */
export function matchPeople(
  faces: Float32Array[],
  roster: { id: string; embeddings: Float32Array[] }[],
  similarity: (a: Float32Array, b: Float32Array) => number,
  threshold = 0.5,
): string[] {
  const found = new Set<string>()
  for (const f of faces) {
    let top: string | null = null
    let best = threshold
    for (const p of roster) {
      for (const e of p.embeddings) {
        const sim = similarity(f, e)
        if (sim >= best && (top === null || sim > best)) {
          best = sim
          top = p.id
        }
      }
    }
    if (top) found.add(top)
  }
  return roster.filter((p) => found.has(p.id)).map((p) => p.id)
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0,
    na = 0,
    nb = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}
