import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Engine, isCorrectSlot, type Photo } from './engine'

function seeded(seed = 1) {
  return () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }
}

const D = (y: number, m = 1, d = 1) => new Date(y, m - 1, d, 12).getTime()
const settle = () => vi.advanceTimersByTimeAsync(0)

function photo(id: string, date: number, extra: Partial<Photo> = {}): Photo {
  return { id, date, hasTime: true, ownerId: null, faces: [], people: [], load: async () => new Blob(), ...extra }
}

function setup(n = 2, photos: Photo[] = [], settings: Partial<Engine['settings']> = {}, rng = seeded()) {
  const e = new Engine('ABCDEF', rng)
  Object.assign(e.settings, { startingCards: 1, minGapDays: 0, ...settings })
  for (let i = 0; i < n; i++) e.addPlayer({ id: `p${i}`, name: `P${i}`, role: 'player', token: `t${i}`, avatar: null })
  e.addToDeck(photos)
  return e
}

async function begin(e: Engine) {
  const ok = e.start()
  await settle()
  return ok
}

const many = (n: number) => Array.from({ length: n }, (_, i) => photo(`x${i}`, D(2015 + (i % 9), 1 + (i % 12), 1 + (i % 27))))
const rightSlot = (e: Engine) => [...Array(e.active!.cards.length + 1).keys()].find((s) => isCorrectSlot(e.active!.cards, s, e.current!.date))!

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('isCorrectSlot', () => {
  const cards = [{ date: 10 }, { date: 20 }, { date: 30 }]
  it('accepts the right gap', () => {
    expect(isCorrectSlot(cards, 0, 5)).toBe(true)
    expect(isCorrectSlot(cards, 1, 15)).toBe(true)
    expect(isCorrectSlot(cards, 3, 99)).toBe(true)
  })
  it('rejects wrong gaps', () => {
    expect(isCorrectSlot(cards, 0, 15)).toBe(false)
    expect(isCorrectSlot(cards, 2, 15)).toBe(false)
    expect(isCorrectSlot(cards, 3, 25)).toBe(false)
  })
  it('treats equal dates as ambiguous-but-correct', () => {
    expect(isCorrectSlot(cards, 1, 10)).toBe(true)
    expect(isCorrectSlot(cards, 0, 10)).toBe(true)
  })
  it('works on empty timeline', () => expect(isCorrectSlot([], 0, 1)).toBe(true))
})

describe('engine', () => {
  it('refuses to start without enough photos', async () => {
    expect(await begin(setup(2, many(2)))).toBe(false)
  })

  it('deals anchors and starts turn of first player', async () => {
    const e = setup(2, many(20))
    expect(await begin(e)).toBe(true)
    expect(e.players.every((p) => p.cards.length === 1)).toBe(true)
    expect(e.phase).toBe('turn')
    expect(e.activeId).toBe('p0')
    expect(e.deck.length).toBe(20 - 2 - 1)
  })

  it('correct placement gives the card to the active player', async () => {
    const e = setup(2, many(20), { challengeSeconds: 0 })
    await begin(e)
    const a = e.active!
    e.place(a.id, rightSlot(e))
    e.lock(a.id)
    expect(e.phase).toBe('reveal')
    expect(e.reveal!.correct).toBe(true)
    expect(a.cards.length).toBe(2)
    expect(a.cards[0].date).toBeLessThanOrEqual(a.cards[1].date!)
  })

  it('wrong placement discards the photo', async () => {
    const e = setup(2, many(20), { challengeSeconds: 0 })
    await begin(e)
    const a = e.active!
    const wrong = [0, 1].find((s) => !isCorrectSlot(a.cards, s, e.current!.date))!
    e.place(a.id, wrong)
    e.lock(a.id)
    expect(e.reveal!.correct).toBe(false)
    expect(e.reveal!.awardedTo).toBeNull()
    expect(a.cards.length).toBe(1)
  })

  it('timer expiry locks in as wrong when nothing was placed', async () => {
    const e = setup(2, many(20), { turnSeconds: 5, challengeSeconds: 0 })
    await begin(e)
    vi.advanceTimersByTime(5100)
    expect(e.phase).toBe('reveal')
    expect(e.reveal!.correct).toBe(false)
  })

  it('a correct challenger steals after a wrong placement', async () => {
    const e = setup(2, many(20), { challengeSeconds: 10 })
    await begin(e)
    const a = e.active!
    const other = e.players.find((p) => p.id !== a.id)!
    const right = rightSlot(e)
    const wrong = 1 - right
    e.place(a.id, wrong)
    e.lock(a.id)
    expect(e.phase).toBe('challenge')
    e.challenge(other.id, wrong)
    expect(e.challenges.length).toBe(0)
    e.challenge(other.id, right)
    expect(e.phase).toBe('reveal')
    expect(e.reveal!.stolen).toBe(true)
    expect(e.reveal!.awardedTo).toBe(other.id)
    expect(other.cards.length).toBe(2)
    expect(other.tokens).toBe(e.settings.tokens - 1)
  })

  it('challenging a correct placement just costs a token', async () => {
    const e = setup(2, many(20), { challengeSeconds: 10 })
    await begin(e)
    const a = e.active!
    const other = e.players.find((p) => p.id !== a.id)!
    const right = rightSlot(e)
    e.place(a.id, right)
    e.lock(a.id)
    e.challenge(other.id, 1 - right)
    expect(e.reveal!.awardedTo).toBe(a.id)
    expect(other.cards.length).toBe(1)
    expect(other.tokens).toBe(e.settings.tokens - 1)
  })

  it('players without tokens cannot challenge', async () => {
    const e = setup(2, many(20), { challengeSeconds: 10, tokens: 0 })
    await begin(e)
    const a = e.active!
    e.place(a.id, 0)
    e.lock(a.id)
    expect(e.phase).toBe('reveal')
  })

  it('wins when reaching the card target', async () => {
    const e = setup(1, many(60), { cardsToWin: 3, challengeSeconds: 0 })
    await begin(e)
    let guard = 0
    while (e.phase !== 'finished' && guard++ < 50) {
      if (e.phase === 'turn') {
        e.place(e.active!.id, rightSlot(e))
        e.lock(e.active!.id)
      } else if (e.phase === 'reveal') {
        e.advance()
        await settle()
      }
    }
    expect(e.phase).toBe('finished')
    expect(e.winnerIds).toEqual(['p0'])
    expect(e.players[0].cards.length).toBe(3)
  })

  it('photo mode never-self avoids own and recognised photos', async () => {
    const photos = [
      ...Array.from({ length: 10 }, (_, i) => photo(`mine${i}`, D(2016, 1 + (i % 12), 1 + i), { people: ['p0'], ownerId: 'p0' })),
      ...Array.from({ length: 10 }, (_, i) => photo(`other${i}`, D(2019, 1 + (i % 12), 1 + i), { ownerId: 'p1' })),
      photo('a', D(2000)),
      photo('b', D(2001)),
    ]
    const e = setup(2, photos, { photoMode: 'never-self', challengeSeconds: 0 })
    await begin(e)
    for (let i = 0; i < 6; i++) {
      const a = e.active!
      if (a.id === 'p0') expect(e.current!.people.includes('p0') || e.current!.ownerId === 'p0').toBe(false)
      e.place(a.id, 0)
      e.lock(a.id)
      e.advance()
      await settle()
    }
  })

  it('photo mode always-self shows photos containing the player', async () => {
    const photos = [
      ...Array.from({ length: 12 }, (_, i) => photo(`p0-${i}`, D(2016, 1 + (i % 12), 1 + i), { people: ['p0'] })),
      ...Array.from({ length: 12 }, (_, i) => photo(`p1-${i}`, D(2019, 1 + (i % 12), 1 + i), { people: ['p1'] })),
      photo('a', D(2000)),
      photo('b', D(2001)),
    ]
    const e = setup(2, photos, { photoMode: 'always-self', challengeSeconds: 0 })
    await begin(e)
    for (let i = 0; i < 4; i++) {
      const a = e.active!
      expect(e.current!.people).toContain(a.id)
      e.place(a.id, 0)
      e.lock(a.id)
      e.advance()
      await settle()
    }
  })

  it('ties on the card target go to a lightning round', async () => {
    const e = setup(2, many(40), { cardsToWin: 2, challengeSeconds: 0 })
    await begin(e)
    e.players.forEach((p) => (p.cards = [...p.cards, { id: 'z' + p.id, date: 1, hasTime: false }, { id: 'y' + p.id, date: 2, hasTime: false }]))
    ;(e as any).pendingEnd = true
    e.advance()
    e.advance()
    await settle()
    expect(e.phase).toBe('lightning')
    const year = new Date(e.current!.date!).getFullYear()
    e.guess('p0', year)
    e.guess('p1', year + 5)
    expect(e.phase).toBe('lightning-reveal')
    e.advance()
    expect(e.phase).toBe('finished')
    expect(e.winnerIds).toEqual(['p0'])
  })

  /** two players level on the card target, about to enter the lightning round */
  async function tied(photos: Photo[]) {
    const e = setup(2, photos, { cardsToWin: 1, challengeSeconds: 0 })
    await begin(e)
    ;(e as any).pendingEnd = true
    return e
  }

  it('the lightning round replaces a photo that fails to load, and can be retried or skipped', async () => {
    let fail = false
    const e = await tied(many(30).map((p) => ({ ...p, load: async () => (fail ? Promise.reject(new Error('phone offline')) : new Blob()) })))
    fail = true
    e.nextTurn()
    await settle()
    expect(e.phase).toBe('lightning') // not silently over
    expect(e.snapshot().loadError).toBe('phone offline')
    fail = false
    e.skipPhoto()
    await settle()
    expect(e.snapshot().loadError).toBeNull()
    expect(e.snapshot().lightning!.timerMs).toBe(10_000)
  })

  it('gives challenge tokens back when the turn is thrown away or restored', async () => {
    const e = setup(2, many(20), { challengeSeconds: 10, tokens: 2 })
    await begin(e)
    e.place('p0', 0)
    e.lock('p0')
    e.challenge('p1', 1)
    expect(e.phase).toBe('reveal') // the only challenger answered
    expect(e.player('p1')!.tokens).toBe(1)

    const f = setup(3, many(20), { challengeSeconds: 10, tokens: 2 })
    await begin(f)
    f.place('p0', 0)
    f.lock('p0')
    f.challenge('p1', 1)
    expect(f.serialize().players[1].tokens).toBe(2)
    f.skipTurn()
    expect(f.player('p1')!.tokens).toBe(2)
  })

  it('snapshot hides the photo date until reveal', async () => {
    const e = setup(2, many(20))
    await begin(e)
    const json = JSON.stringify(e.snapshot().turn)
    expect(json).not.toContain(String(e.current!.date))
    expect(e.snapshot().reveal).toBeNull()
  })

  it('skips disconnected players', async () => {
    const e = setup(3, many(30), { challengeSeconds: 0 })
    await begin(e)
    e.setConnected('p2', false)
    const seen = new Set<string>()
    for (let i = 0; i < 6; i++) {
      seen.add(e.activeId!)
      e.advance()
      e.advance()
      await settle()
    }
    expect(seen.has('p2')).toBe(false)
  })
})

describe('slow or failing photos', () => {
  it('does not start the clock until the photo has loaded', async () => {
    let done!: () => void
    const slow = new Promise<Blob>((r) => (done = () => r(new Blob())))
    const photos = [...many(20).map((p) => ({ ...p, load: () => slow }))]
    const e = setup(2, photos, { turnSeconds: 5, challengeSeconds: 0 })
    e.start()
    await settle()
    expect(e.snapshot().loading).toBe(true)
    expect(e.snapshot().turn!.timerMs).toBeNull()
    vi.advanceTimersByTime(60_000)
    expect(e.phase).toBe('turn') // nothing timed out while loading
    e.place('p0', 0)
    e.lock('p0')
    expect(e.phase).toBe('turn') // cannot lock in what you cannot see
    done()
    await settle()
    expect(e.snapshot().loading).toBe(false)
    expect(e.snapshot().turn!.timerMs).toBe(5000)
  })

  it('replaces a photo that fails to load and says so', async () => {
    const photos = many(20).map((p, i) => (i < 2 ? { ...p, ownerId: 'x', load: async () => Promise.reject(new Error('phone offline')) } : p))
    const e = setup(2, photos, { challengeSeconds: 0 }, seeded(3))
    await begin(e)
    await settle()
    expect(e.snapshot().loadError).toBeNull()
    expect(e.snapshot().loading).toBe(false)
  })

  it('shows an error after repeated failures and can retry or skip', async () => {
    let fail = true
    const photos = many(30).map((p) => ({ ...p, load: async () => (fail ? Promise.reject(new Error('phone offline')) : new Blob()) }))
    // keep the three anchors loading ok: they do not call load()
    const e = setup(1, photos, { challengeSeconds: 0 })
    await begin(e)
    await settle()
    expect(e.snapshot().loadError).toBe('phone offline')
    expect(e.snapshot().loading).toBe(false)
    fail = false
    e.retryLoad()
    await settle()
    expect(e.snapshot().loadError).toBeNull()
    expect(e.snapshot().turn!.timerMs).not.toBeNull()
    const shown = e.current
    e.skipPhoto()
    expect(e.current).toBe(shown) // a photo on screen is not skipped
  })
})

describe('pause', () => {
  it('freezes the timer and blocks input until resumed', async () => {
    const e = setup(2, many(20), { turnSeconds: 20, challengeSeconds: 0 })
    await begin(e)
    vi.advanceTimersByTime(5000)
    e.pause()
    const left = e.snapshot().turn!.timerMs!
    expect(left).toBeGreaterThan(14_000)
    expect(left).toBeLessThanOrEqual(15_000)
    vi.advanceTimersByTime(60_000)
    expect(e.phase).toBe('turn')
    e.place('p0', 0)
    expect(e.slot).toBeNull()
    expect(e.snapshot().paused).toBe(true)
    e.resume()
    expect(e.snapshot().paused).toBe(false)
    vi.advanceTimersByTime(left + 100)
    expect(e.phase).toBe('reveal')
  })

  it('a photo that finishes loading while paused starts its timer on resume', async () => {
    let done!: () => void
    const slow = new Promise<Blob>((r) => (done = () => r(new Blob())))
    const e = setup(
      2,
      many(20).map((p) => ({ ...p, load: () => slow })),
      { turnSeconds: 10, challengeSeconds: 0 },
    )
    e.start()
    await settle()
    e.pause()
    done()
    await settle()
    expect(e.snapshot().turn!.timerMs).toBe(10_000)
    vi.advanceTimersByTime(60_000)
    expect(e.phase).toBe('turn')
    e.resume()
    vi.advanceTimersByTime(10_100)
    expect(e.phase).toBe('reveal')
  })
})

describe('reconnecting', () => {
  it('a solo player who is offline at turn start gets the turn back when they return', async () => {
    // regression: the presenter stayed on "Loading photo…" forever
    const e = setup(1, many(20), { challengeSeconds: 0 })
    e.setConnected('p0', false)
    e.start()
    await settle()
    expect(e.current).toBeNull()
    expect(e.waiting).toBe(true)
    e.setConnected('p0', true)
    await settle()
    expect(e.current).not.toBeNull()
    expect(e.snapshot().loading).toBe(false)
    expect(e.snapshot().turn!.timerMs).not.toBeNull()
  })
})

describe('stress: whole games with many players and photos', () => {
  for (const mode of ['mixed', 'never-self', 'always-self'] as const) {
    it(`8 players, 1000 photos, mode ${mode}, random play ends cleanly`, async () => {
      const rng = seeded(42)
      const owners = Array.from({ length: 8 }, (_, i) => `p${i}`)
      const photos = Array.from({ length: 1000 }, (_, i) =>
        photo(`s${i}`, D(2012 + Math.floor(rng() * 14), 1 + Math.floor(rng() * 12), 1 + Math.floor(rng() * 27)), {
          ownerId: owners[i % 8],
          people: rng() < 0.4 ? [owners[Math.floor(rng() * 8)]] : [],
        }),
      )
      const e = setup(8, photos, { photoMode: mode, cardsToWin: 6, tokens: 2, challengeSeconds: 5, minGapDays: 1 }, rng)
      await begin(e)
      let guard = 0
      const seenPhotos = new Set<string>()
      while (e.phase !== 'finished' && guard++ < 3000) {
        await settle()
        if (e.phase === 'turn') {
          expect(seenPhotos.has(e.current!.id)).toBe(false) // a photo is never shown twice
          seenPhotos.add(e.current!.id)
          const a = e.active!
          // 70% of the time play the right slot
          const slot = rng() < 0.7 ? rightSlot(e) : Math.floor(rng() * (a.cards.length + 1))
          e.place(a.id, slot)
          e.lock(a.id)
        } else if (e.phase === 'challenge') {
          for (const p of e.players) if (p.id !== e.activeId && rng() < 0.3) e.challenge(p.id, Math.floor(rng() * (e.active!.cards.length + 1)))
          if (e.phase === 'challenge') e.advance()
        } else if (e.phase === 'reveal') {
          e.advance()
        } else if (e.phase === 'lightning') {
          for (const id of (e.snapshot().lightning as any).contenders) e.guess(id, 2000 + Math.floor(rng() * 25))
        } else if (e.phase === 'lightning-reveal') {
          e.advance()
        }
      }
      expect(e.phase).toBe('finished')
      expect(e.winnerIds.length).toBeGreaterThan(0)
      for (const p of e.players) {
        // timelines are always sorted and tokens never negative
        expect(p.cards.map((c) => c.date)).toEqual(p.cards.map((c) => c.date).sort((a, b) => a! - b!))
        expect(p.tokens).toBeGreaterThanOrEqual(0)
      }
      // every card in play is unique across players
      const ids = e.players.flatMap((p) => p.cards.map((c) => c.id))
      expect(new Set(ids).size).toBe(ids.length)
    })
  }
})

describe('versus mode', () => {
  const at = (lat: number, lon: number) => ({ lat, lon })
  const geo = (n: number, at0 = at(48.85, 2.35)) =>
    Array.from({ length: n }, (_, i) => photo(`g${i}`, D(2015 + (i % 9), 1 + (i % 12), 1 + (i % 27)), { gps: at0 }))

  it('no starting cards, closest pin wins the card', async () => {
    const e = setup(3, geo(20), { gameMode: 'versus' })
    expect(await begin(e)).toBe(true)
    expect(e.players.every((p) => p.cards.length === 0)).toBe(true)
    e.mapGuess('p0', at(40, 0))
    e.mapGuess('p1', at(48.9, 2.3))
    expect(e.phase).toBe('turn')
    e.mapGuess('p2', at(-30, 100))
    expect(e.phase).toBe('reveal')
    expect(e.reveal?.map?.winnerId).toBe('p1')
    expect(e.reveal?.cardsTo).toEqual(['p1'])
    expect(e.player('p1')!.cards.length).toBe(1)
  })

  it('guesses are final and timeline actions are ignored', async () => {
    const e = setup(2, geo(10), { gameMode: 'versus' })
    await begin(e)
    e.place('p0', 0)
    e.lock('p0')
    expect(e.phase).toBe('turn')
    e.mapGuess('p0', at(0, 0))
    e.mapGuess('p0', at(48.85, 2.35))
    expect(e.mapGuesses.get('p0')).toEqual(at(0, 0))
  })

  it('nobody pinning gives no card', async () => {
    const e = setup(2, geo(10), { gameMode: 'versus', turnSeconds: 5 })
    await begin(e)
    vi.advanceTimersByTime(5000)
    expect(e.phase).toBe('reveal')
    expect(e.reveal?.cardsTo).toEqual([])
  })
})

describe('map mode (cards on your own map)', () => {
  const at = (lat: number, lon: number) => ({ lat, lon })
  const AMS = at(52.37, 4.9)
  const BEL = at(50.85, 4.35)
  // anchors are random, so give the active player known cards
  async function ready(truth: { lat: number; lon: number }, challengeSeconds = 0) {
    const photos = Array.from({ length: 12 }, (_, i) => photo(`m${i}`, D(2015 + i), { gps: truth }))
    const e = setup(2, photos, { gameMode: 'map', challengeSeconds })
    await begin(e)
    const a = e.active!
    a.cards = [
      { id: 'au', date: 1, hasTime: true, gps: at(-33.9, 151.2) },
      { id: 'us', date: 2, hasTime: true, gps: at(40.7, -74) },
    ]
    return { e, a }
  }

  it('anchors carry a location and no timeline is needed', async () => {
    const e = setup(
      2,
      Array.from({ length: 10 }, (_, i) => photo(`m${i}`, D(2015 + i), { gps: AMS })),
      { gameMode: 'map' },
    )
    await begin(e)
    expect(e.players.every((p) => p.cards.length === 1 && !!p.cards[0].gps)).toBe(true)
  })

  it('wins when the pin is closer than every card on the map', async () => {
    const { e, a } = await ready(BEL)
    e.mapGuess(a.id, AMS)
    expect(e.phase).toBe('reveal')
    expect(e.reveal?.correct).toBe(true)
    expect(a.cards.length).toBe(3)
  })

  it('loses when an existing card is closer', async () => {
    const { e, a } = await ready(at(45.4, -75.7)) // Ottawa: the New York card is closer than a Netherlands pin
    e.mapGuess(a.id, AMS)
    expect(e.reveal?.correct).toBe(false)
    expect(a.cards.length).toBe(2)
    expect(e.reveal?.cardsTo).toEqual([])
  })

  it('a challenger with a closer pin steals the card', async () => {
    const { e, a } = await ready(at(45.4, -75.7), 10)
    e.mapGuess(a.id, AMS)
    expect(e.phase).toBe('challenge')
    const other = e.players.find((p) => p.id !== a.id)!
    e.mapGuess(other.id, at(45, -75))
    expect(e.phase).toBe('reveal')
    expect(e.reveal?.stolen).toBe(true)
    expect(e.reveal?.cardsTo).toEqual([other.id])
    expect(other.tokens).toBe(e.settings.tokens - 1)
  })

  it('running out of time without a pin loses the card', async () => {
    const { e, a } = await ready(BEL)
    vi.advanceTimersByTime(e.settings.turnSeconds * 1000)
    expect(e.phase).toBe('reveal')
    expect(e.reveal?.correct).toBe(false)
    expect(a.cards.length).toBe(2)
  })
})

describe('timeline mode', () => {
  it('ignores map guesses', async () => {
    const e = setup(2, many(10))
    await begin(e)
    e.mapGuess('p0', { lat: 1, lon: 1 })
    expect(e.mapGuesses.size).toBe(0)
  })
})

describe('reset', () => {
  it('goes back to the lobby with the same players and no cards', async () => {
    const e = setup(2, many(12))
    await begin(e)
    e.endNow()
    expect(e.phase).toBe('finished')
    e.reset()
    expect(e.phase).toBe('lobby')
    expect(e.locked).toBe(false)
    expect(e.players).toHaveLength(2)
    expect(e.players.every((p) => p.cards.length === 0)).toBe(true)
    e.addToDeck(many(12))
    expect(e.start()).toBe(true)
  })
})
