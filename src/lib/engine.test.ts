import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Engine, isCorrectSlot, type Photo } from './engine'

function seeded(seed = 1) {
  return () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }
}

const D = (y: number, m = 1, d = 1) => new Date(y, m - 1, d, 12).getTime()

function photo(id: string, date: number, extra: Partial<Photo> = {}): Photo {
  return { id, date, hasTime: true, ownerId: null, faces: [], people: [], load: async () => new Blob(), ...extra }
}

function setup(n = 2, photos: Photo[] = [], settings: Partial<Engine['settings']> = {}) {
  const e = new Engine('ABCDEF', seeded())
  Object.assign(e.settings, { startingCards: 1, minGapDays: 0, ...settings })
  for (let i = 0; i < n; i++) e.addPlayer({ id: `p${i}`, name: `P${i}`, role: 'player', token: `t${i}`, avatar: null })
  e.addToDeck(photos)
  return e
}

const many = (n: number) => Array.from({ length: n }, (_, i) => photo(`x${i}`, D(2015 + (i % 9), 1 + (i % 12), 1 + (i % 27))))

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
  it('refuses to start without enough photos', () => {
    expect(setup(2, many(2)).start()).toBe(false)
  })

  it('deals anchors and starts turn of first player', () => {
    const e = setup(2, many(20))
    expect(e.start()).toBe(true)
    expect(e.players.every((p) => p.cards.length === 1)).toBe(true)
    expect(e.phase).toBe('turn')
    expect(e.activeId).toBe('p0')
    expect(e.deck.length).toBe(20 - 2 - 1)
  })

  it('correct placement gives the card to the active player', () => {
    const e = setup(2, many(20), { challengeSeconds: 0 })
    e.start()
    const a = e.active!
    const date = e.current!.date
    const slot = [0, 1].find((s) => isCorrectSlot(a.cards, s, date))!
    e.place(a.id, slot)
    e.lock(a.id)
    expect(e.phase).toBe('reveal')
    expect(e.reveal!.correct).toBe(true)
    expect(a.cards.length).toBe(2)
    expect(a.cards[0].date).toBeLessThanOrEqual(a.cards[1].date)
  })

  it('wrong placement discards the photo', () => {
    const e = setup(2, many(20), { challengeSeconds: 0 })
    e.start()
    const a = e.active!
    const date = e.current!.date
    const wrong = [0, 1].find((s) => !isCorrectSlot(a.cards, s, date))!
    e.place(a.id, wrong)
    e.lock(a.id)
    expect(e.reveal!.correct).toBe(false)
    expect(e.reveal!.awardedTo).toBeNull()
    expect(a.cards.length).toBe(1)
  })

  it('timer expiry locks in as wrong when nothing was placed', () => {
    const e = setup(2, many(20), { turnSeconds: 5, challengeSeconds: 0 })
    e.start()
    vi.advanceTimersByTime(5100)
    expect(e.phase).toBe('reveal')
    expect(e.reveal!.correct).toBe(false)
  })

  it('a correct challenger steals after a wrong placement', () => {
    const e = setup(2, many(20), { challengeSeconds: 10 })
    e.start()
    const a = e.active!
    const other = e.players.find((p) => p.id !== a.id)!
    const date = e.current!.date
    const right = [0, 1].find((s) => isCorrectSlot(a.cards, s, date))!
    const wrong = 1 - right
    e.place(a.id, wrong)
    e.lock(a.id)
    expect(e.phase).toBe('challenge')
    e.challenge(other.id, wrong) // same slot is not allowed
    expect(e.challenges.length).toBe(0)
    e.challenge(other.id, right)
    expect(e.phase).toBe('reveal') // everybody challenged -> resolves early
    expect(e.reveal!.stolen).toBe(true)
    expect(e.reveal!.awardedTo).toBe(other.id)
    expect(other.cards.length).toBe(2)
    expect(other.tokens).toBe(e.settings.tokens - 1)
  })

  it('challenging a correct placement just costs a token', () => {
    const e = setup(2, many(20), { challengeSeconds: 10 })
    e.start()
    const a = e.active!
    const other = e.players.find((p) => p.id !== a.id)!
    const date = e.current!.date
    const right = [0, 1].find((s) => isCorrectSlot(a.cards, s, date))!
    e.place(a.id, right)
    e.lock(a.id)
    e.challenge(other.id, 1 - right)
    expect(e.reveal!.awardedTo).toBe(a.id)
    expect(other.cards.length).toBe(1)
    expect(other.tokens).toBe(e.settings.tokens - 1)
  })

  it('players without tokens cannot challenge', () => {
    const e = setup(2, many(20), { challengeSeconds: 10, tokens: 0 })
    e.start()
    const a = e.active!
    e.place(a.id, 0)
    e.lock(a.id)
    expect(e.phase).toBe('reveal') // nobody can challenge, skipped
  })

  it('wins when reaching the card target', () => {
    const e = setup(1, many(60), { cardsToWin: 3, challengeSeconds: 0 })
    e.start()
    let guard = 0
    while (e.phase !== 'finished' && guard++ < 50) {
      if (e.phase === 'turn') {
        const a = e.active!
        const slot = [...Array(a.cards.length + 1).keys()].find((s) => isCorrectSlot(a.cards, s, e.current!.date))!
        e.place(a.id, slot)
        e.lock(a.id)
      } else if (e.phase === 'reveal') e.advance()
    }
    expect(e.phase).toBe('finished')
    expect(e.winnerIds).toEqual(['p0'])
    expect(e.players[0].cards.length).toBe(3)
  })

  it('photo mode never-self avoids own and recognised photos', () => {
    const photos = [
      ...Array.from({ length: 10 }, (_, i) => photo(`mine${i}`, D(2016, 1 + (i % 12), 1 + i), { people: ['p0'], ownerId: 'p0' })),
      ...Array.from({ length: 10 }, (_, i) => photo(`other${i}`, D(2019, 1 + (i % 12), 1 + i), { ownerId: 'p1' })),
      photo('a', D(2000)),
      photo('b', D(2001)),
    ]
    const e = setup(2, photos, { photoMode: 'never-self', challengeSeconds: 0 })
    e.start()
    for (let i = 0; i < 6; i++) {
      const a = e.active!
      if (a.id === 'p0') expect(e.current!.people.includes('p0') || e.current!.ownerId === 'p0').toBe(false)
      e.place(a.id, 0)
      e.lock(a.id)
      e.advance()
    }
  })

  it('photo mode always-self shows photos containing the player', () => {
    const photos = [
      ...Array.from({ length: 12 }, (_, i) => photo(`p0-${i}`, D(2016, 1 + (i % 12), 1 + i), { people: ['p0'] })),
      ...Array.from({ length: 12 }, (_, i) => photo(`p1-${i}`, D(2019, 1 + (i % 12), 1 + i), { people: ['p1'] })),
      photo('a', D(2000)),
      photo('b', D(2001)),
    ]
    const e = setup(2, photos, { photoMode: 'always-self', challengeSeconds: 0 })
    e.start()
    for (let i = 0; i < 4; i++) {
      const a = e.active!
      expect(e.current!.people).toContain(a.id)
      e.place(a.id, 0)
      e.lock(a.id)
      e.advance()
    }
  })

  it('ties on the card target go to a lightning round', () => {
    const e = setup(2, many(40), { cardsToWin: 2, challengeSeconds: 0 })
    e.start()
    // force both players to the same count
    e.players.forEach((p) => (p.cards = [...p.cards, { id: 'z' + p.id, date: 1, hasTime: false }, { id: 'y' + p.id, date: 2, hasTime: false }]))
    ;(e as any).pendingEnd = true
    e.advance() // finish current turn (force-lock)
    e.advance() // reveal -> nextTurn -> pendingEnd -> lightning
    expect(e.phase).toBe('lightning')
    const year = new Date(e.current!.date).getFullYear()
    e.guess('p0', year)
    e.guess('p1', year + 5)
    expect(e.phase).toBe('lightning-reveal')
    e.advance()
    expect(e.phase).toBe('finished')
    expect(e.winnerIds).toEqual(['p0'])
  })

  it('snapshot hides the photo date until reveal', () => {
    const e = setup(2, many(20))
    e.start()
    const json = JSON.stringify(e.snapshot().turn)
    expect(json).not.toContain(String(e.current!.date))
    expect(e.snapshot().reveal).toBeNull()
  })

  it('skips disconnected players', () => {
    const e = setup(3, many(30), { challengeSeconds: 0 })
    e.start()
    e.setConnected('p2', false)
    const seen = new Set<string>()
    for (let i = 0; i < 6; i++) {
      seen.add(e.activeId!)
      e.advance()
      e.advance()
    }
    expect(seen.has('p2')).toBe(false)
  })
})

describe('versus mode', () => {
  const at = (lat: number, lon: number) => ({ lat, lon })
  const geo = (n: number, at0 = at(48.85, 2.35)) => Array.from({ length: n }, (_, i) => photo(`g${i}`, D(2015 + (i % 9), 1 + (i % 12), 1 + (i % 27)), { gps: at0 }))

  it('no starting cards, closest pin wins the card', () => {
    const e = setup(3, geo(20), { gameMode: 'versus' })
    expect(e.start()).toBe(true)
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

  it('guesses are final and timeline actions are ignored', () => {
    const e = setup(2, geo(10), { gameMode: 'versus' })
    e.start()
    e.place('p0', 0)
    e.lock('p0')
    expect(e.phase).toBe('turn')
    e.mapGuess('p0', at(0, 0))
    e.mapGuess('p0', at(48.85, 2.35))
    expect(e.mapGuesses.get('p0')).toEqual(at(0, 0))
  })

  it('nobody pinning gives no card', () => {
    const e = setup(2, geo(10), { gameMode: 'versus', turnSeconds: 5 })
    e.start()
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
  function ready(truth: { lat: number; lon: number }, challengeSeconds = 0) {
    const photos = Array.from({ length: 12 }, (_, i) => photo(`m${i}`, D(2015 + i), { gps: truth }))
    const e = setup(2, photos, { gameMode: 'map', challengeSeconds })
    e.start()
    const a = e.active!
    a.cards = [
      { id: 'au', date: 1, hasTime: true, gps: at(-33.9, 151.2) },
      { id: 'us', date: 2, hasTime: true, gps: at(40.7, -74) },
    ]
    return { e, a }
  }

  it('anchors carry a location and no timeline is needed', () => {
    const e = setup(2, Array.from({ length: 10 }, (_, i) => photo(`m${i}`, D(2015 + i), { gps: AMS })), { gameMode: 'map' })
    e.start()
    expect(e.players.every((p) => p.cards.length === 1 && !!p.cards[0].gps)).toBe(true)
  })

  it('wins when the pin is closer than every card on the map', () => {
    const { e, a } = ready(BEL)
    e.mapGuess(a.id, AMS)
    expect(e.phase).toBe('reveal')
    expect(e.reveal?.correct).toBe(true)
    expect(a.cards.length).toBe(3)
  })

  it('loses when an existing card is closer', () => {
    const { e, a } = ready(at(45.4, -75.7)) // Ottawa: the New York card is closer than a Netherlands pin
    e.mapGuess(a.id, AMS)
    expect(e.reveal?.correct).toBe(false)
    expect(a.cards.length).toBe(2)
    expect(e.reveal?.cardsTo).toEqual([])
  })

  it('a challenger with a closer pin steals the card', () => {
    const { e, a } = ready(at(45.4, -75.7), 10)
    e.mapGuess(a.id, AMS)
    expect(e.phase).toBe('challenge')
    const other = e.players.find((p) => p.id !== a.id)!
    e.mapGuess(other.id, at(45, -75))
    expect(e.phase).toBe('reveal')
    expect(e.reveal?.stolen).toBe(true)
    expect(e.reveal?.cardsTo).toEqual([other.id])
    expect(other.tokens).toBe(e.settings.tokens - 1)
  })

  it('running out of time without a pin loses the card', () => {
    const { e, a } = ready(BEL)
    vi.advanceTimersByTime(e.settings.turnSeconds * 1000)
    expect(e.phase).toBe('reveal')
    expect(e.reveal?.correct).toBe(false)
    expect(a.cards.length).toBe(2)
  })
})

describe('timeline mode', () => {
  it('ignores map guesses', () => {
    const e = setup(2, many(10))
    e.start()
    e.mapGuess('p0', { lat: 1, lon: 1 })
    expect(e.mapGuesses.size).toBe(0)
  })
})
