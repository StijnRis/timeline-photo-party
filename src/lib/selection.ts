/**
 * Smart photo selection. Pure functions so they run on a phone (before upload)
 * and on the presenter (for the USB library) and can be unit tested.
 */

export interface Candidate {
  id: string
  date: number | null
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

const MONTH_MS = 30 * 24 * 3600 * 1000

export function monthBucket(date: number): number {
  return Math.floor(date / MONTH_MS)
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

  // 1. people coverage, spread over time for each person
  for (const pid of shuffle(people, rng)) {
    const mine = shuffle(
      pool.filter((c) => c.people.includes(pid)),
      rng,
    )
    let got = [...chosen.values()].filter((c) => c.people.includes(pid)).length
    // prefer photos from months not yet represented for this person
    const usedMonths = new Set([...chosen.values()].filter((c) => c.people.includes(pid)).map((c) => monthBucket(c.date as number)))
    for (const c of mine) {
      if (got >= minPer || chosen.size >= o.count) break
      if (chosen.has(c.id)) continue
      const m = monthBucket(c.date as number)
      if (usedMonths.has(m) && mine.some((x) => !chosen.has(x.id) && !usedMonths.has(monthBucket(x.date as number)))) continue
      chosen.set(c.id, c)
      usedMonths.add(m)
      got++
    }
  }

  // 2. fill round-robin over months
  const buckets = new Map<number, Candidate[]>()
  for (const c of shuffle(pool, rng)) {
    if (chosen.has(c.id)) continue
    const b = monthBucket(c.date as number)
    if (!buckets.has(b)) buckets.set(b, [])
    buckets.get(b)!.push(c)
  }
  // months already represented are served last
  const have = new Map<number, number>()
  for (const c of chosen.values()) {
    const b = monthBucket(c.date as number)
    have.set(b, (have.get(b) ?? 0) + 1)
  }
  while (chosen.size < o.count && buckets.size) {
    const order = shuffle([...buckets.keys()], rng).sort((a, b) => (have.get(a) ?? 0) - (have.get(b) ?? 0))
    let progressed = false
    for (const b of order) {
      if (chosen.size >= o.count) break
      const list = buckets.get(b)!
      const c = list.pop()
      if (c) {
        chosen.set(c.id, c)
        have.set(b, (have.get(b) ?? 0) + 1)
        progressed = true
      }
      if (!list.length) buckets.delete(b)
    }
    if (!progressed) break
  }
  return [...chosen.values()]
}

/** Which players appear in a photo, given its face embeddings. */
export function matchPeople(
  faces: Float32Array[],
  roster: { id: string; embeddings: Float32Array[] }[],
  similarity: (a: Float32Array, b: Float32Array) => number,
  threshold = 0.5,
): string[] {
  const out: string[] = []
  for (const p of roster) {
    if (!p.embeddings.length) continue
    let best = 0
    for (const f of faces) for (const e of p.embeddings) best = Math.max(best, similarity(f, e))
    if (best >= threshold) out.push(p.id)
  }
  return out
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
