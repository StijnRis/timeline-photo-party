import { describe, expect, it } from 'vitest'
import { cosineSimilarity, filterCandidates, hamming, matchPeople, selectPhotos, spreadSample, type Candidate } from './selection'

const MONTH = 30 * 24 * 3600 * 1000
let n = 0
function cand(monthIdx: number, o: Partial<Candidate> = {}): Candidate {
  n++
  return {
    id: `c${n}`,
    date: 1_500_000_000_000 + monthIdx * MONTH + n * 100_000,
    hash: n.toString(16).padStart(4, '0') + '0123456789ab'.slice(0, 12).split('').reverse().join(''),
    sharp: 100,
    w: 1920,
    h: 1080,
    people: [],
    ...o,
  }
}
// distinct hashes so nothing is flagged as duplicate
function distinct(i: number): string {
  return ((BigInt('0x9e3779b97f4a7c15') * BigInt(i + 1)) & BigInt('0xffffffffffffffff')).toString(16).padStart(16, '0')
}
function make(monthIdx: number, o: Partial<Candidate> = {}) {
  const c = cand(monthIdx, o)
  c.hash = o.hash ?? distinct(n * 7919)
  return c
}

describe('hamming', () => {
  it('counts differing bits', () => {
    expect(hamming('0000000000000000', '0000000000000000')).toBe(0)
    expect(hamming('0000000000000000', 'ffffffffffffffff')).toBe(64)
    expect(hamming('0000000000000001', '0000000000000000')).toBe(1)
  })
})

describe('filterCandidates', () => {
  it('drops undated, tiny and blurry photos', () => {
    const good = make(1)
    const items = [good, make(2, { date: null }), make(3, { w: 100, h: 100 }), make(4, { sharp: 1 })]
    expect(filterCandidates(items, { count: 10 }).map((c) => c.id)).toEqual([good.id])
  })
  it('keeps the sharpest of near-duplicates', () => {
    const a = make(1, { hash: '0000000000000000', sharp: 50 })
    const b = make(1, { hash: '0000000000000001', sharp: 200 })
    const c = make(5, { hash: 'ffffffffffffffff' })
    const out = filterCandidates([a, b, c], { count: 10 })
    expect(out.map((x) => x.id).sort()).toEqual([b.id, c.id].sort())
  })
})

describe('selectPhotos', () => {
  it('spreads picks over time instead of clustering', () => {
    // 90 photos in month 0 (a trip), 10 photos spread over 10 other months
    const trip = Array.from({ length: 90 }, () => make(0))
    const rest = Array.from({ length: 10 }, (_, i) => make(i + 1))
    const out = selectPhotos([...trip, ...rest], { count: 10 })
    const months = new Set(out.map((c) => Math.floor((c.date as number) / MONTH)))
    expect(out.length).toBe(10)
    expect(months.size).toBeGreaterThanOrEqual(8)
  })
  it('covers every known person', () => {
    const items = [...Array.from({ length: 40 }, (_, i) => make(i % 10, { people: ['a'] })), ...Array.from({ length: 5 }, (_, i) => make(i, { people: ['b'] }))]
    const out = selectPhotos(items, { count: 12, people: ['a', 'b'], minPerPerson: 3 })
    expect(out.filter((c) => c.people.includes('b')).length).toBeGreaterThanOrEqual(3)
    expect(out.filter((c) => c.people.includes('a')).length).toBeGreaterThanOrEqual(3)
  })
  it('returns everything when fewer than requested', () => {
    const items = Array.from({ length: 4 }, (_, i) => make(i))
    expect(selectPhotos(items, { count: 10 }).length).toBe(4)
  })
})

describe('matchPeople', () => {
  it('matches by best similarity above threshold', () => {
    const me = new Float32Array([1, 0, 0])
    const you = new Float32Array([0, 1, 0])
    const out = matchPeople(
      [new Float32Array([0.9, 0.1, 0])],
      [
        { id: 'me', embeddings: [me] },
        { id: 'you', embeddings: [you] },
      ],
      cosineSimilarity,
      0.8,
    )
    expect(out).toEqual(['me'])
  })
  it('credits a face to the player it resembles most, not to every lookalike', () => {
    const anna = new Float32Array([1, 0.2, 0])
    const bob = new Float32Array([1, 0.5, 0])
    const face = new Float32Array([1, 0.45, 0])
    const roster = [
      { id: 'anna', embeddings: [anna] },
      { id: 'bob', embeddings: [bob] },
    ]
    expect(matchPeople([face], roster, cosineSimilarity, 0.8)).toEqual(['bob'])
    // two different faces still credit two players
    expect(matchPeople([face, new Float32Array([1, 0.1, 0])], roster, cosineSimilarity, 0.8)).toEqual(['anna', 'bob'])
  })
})

describe('spreadSample', () => {
  const DAY = 24 * 3600 * 1000
  const T0 = 1_400_000_000_000
  const home = { lat: 52.0, lon: 4.0 }
  const friend = { lat: 52.004, lon: 4.004 } // ~500 m away
  const france = { lat: 46.5, lon: 2.5 }
  const japan = { lat: 35.7, lon: 139.7 }
  let k = 0
  const item = (days: number, gps: { lat: number; lon: number } | null) => ({ id: `s${k++}`, date: T0 + days * DAY, gps })
  const seeded = (seed = 1) => {
    let x = seed
    return () => (x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296
  }

  it('returns everything when there is no need to sample', () => {
    const a = [item(1, null), item(2, null)]
    expect(spreadSample(a, 5)).toHaveLength(2)
    expect(spreadSample(a, 0)).toHaveLength(0)
  })

  it('adapts to the date range: a busy week does not crowd out a few years', () => {
    const items = [...Array.from({ length: 900 }, (_, i) => item(2000 + (i % 7), null)), ...Array.from({ length: 60 }, (_, i) => item(i * 30, null))]
    const out = spreadSample(items, 40, seeded())
    const early = out.filter((c) => (c.date - T0) / DAY < 1900)
    expect(early.length).toBeGreaterThanOrEqual(20)
  })

  it('separates a house from its neighbour, and treats Japan like France', () => {
    const items = [
      ...Array.from({ length: 300 }, () => item(10, home)),
      ...Array.from({ length: 300 }, () => item(10, friend)),
      ...Array.from({ length: 300 }, () => item(10, france)),
      ...Array.from({ length: 300 }, () => item(10, japan)),
    ]
    const out = spreadSample(items, 8, seeded(3))
    const at = (g: { lat: number; lon: number }) => out.filter((c) => c.gps === g).length
    expect(at(home)).toBeGreaterThanOrEqual(1)
    expect(at(friend)).toBeGreaterThanOrEqual(1)
    expect(at(france)).toBeGreaterThanOrEqual(1)
    expect(at(japan)).toBeGreaterThanOrEqual(1)
    // a faraway place is not worth more than another faraway place
    expect(Math.abs(at(france) - at(japan))).toBeLessThanOrEqual(2)
  })

  it('every prefix of the result is spread out, and seeds are respected', () => {
    const items = Array.from({ length: 500 }, (_, i) => item(i, null))
    const out = spreadSample(items, 10, seeded(5))
    const first4 = out
      .slice(0, 4)
      .map((c) => c.date)
      .sort((a, b) => a - b)
    expect(first4[3] - first4[0]).toBeGreaterThan(250 * DAY)
    const seed = [item(0, null)]
    const more = spreadSample(items, 3, seeded(5), seed)
    expect(more.every((c) => c.date - T0 > 100 * DAY)).toBe(true)
  })

  it('handles 25000 photos quickly', () => {
    const rng = seeded(9)
    const items = Array.from({ length: 25000 }, () => item(rng() * 4000, rng() < 0.8 ? { lat: 40 + rng() * 10, lon: rng() * 10 } : null))
    const t = Date.now()
    const out = spreadSample(items, 450, rng)
    expect(out).toHaveLength(450)
    expect(new Set(out.map((c) => c.id)).size).toBe(450)
    expect(Date.now() - t).toBeLessThan(8000)
  })
})

describe('selectPhotos at scale', () => {
  it('handles 3000 candidates quickly and respects owner balance and spread', () => {
    const items: Candidate[] = []
    for (let i = 0; i < 3000; i++) {
      const owner = i < 2400 ? 'big' : `small${i % 4}`
      items.push(make(i % 60, { owner, people: i % 3 === 0 ? ['a'] : i % 7 === 0 ? ['b'] : [] }))
    }
    const t = Date.now()
    const out = selectPhotos(items, { count: 150, maxPerOwner: 60, people: ['a', 'b'], minPerPerson: 10 })
    expect(Date.now() - t).toBeLessThan(5000)
    expect(out.length).toBe(150)
    expect(out.filter((c) => c.owner === 'big').length).toBeLessThanOrEqual(60)
    expect(new Set(out.map((c) => Math.floor((c.date as number) / MONTH))).size).toBeGreaterThan(40)
    expect(out.filter((c) => c.people.includes('b')).length).toBeGreaterThanOrEqual(10)
    expect(new Set(out.map((c) => c.id)).size).toBe(150)
  })
})
