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

describe('map modes', () => {
  const at = (lat: number, lon: number) => ({ lat, lon })
  const geo = (n: number) => Array.from({ length: n }, (_, i) => photo(`g${i}`, D(2015 + (i % 9), 1 + (i % 12), 1 + (i % 27)), { gps: at(48.85, 2.35) }))

  it('map mode: no starting cards, closest pin wins the card', () => {
    const e = setup(3, geo(20), { gameMode: 'map' })
    expect(e.start()).toBe(true)
    expect(e.players.every((p) => p.cards.length === 0)).toBe(true)
    e.mapGuess('p0', at(40, 0)) // ~1000 km
    e.mapGuess('p1', at(48.9, 2.3)) // very close
    expect(e.phase).toBe('turn')
    e.mapGuess('p2', at(-30, 100))
    expect(e.phase).toBe('reveal')
    expect(e.reveal?.map?.winnerId).toBe('p1')
    expect(e.reveal?.cardsTo).toEqual(['p1'])
    expect(e.player('p1')!.cards.length).toBe(1)
    expect(e.player('p0')!.cards.length).toBe(0)
  })

  it('map mode: guesses are final and timeline actions are ignored', () => {
    const e = setup(2, geo(10), { gameMode: 'map' })
    e.start()
    e.place('p0', 0)
    e.lock('p0')
    expect(e.phase).toBe('turn')
    e.mapGuess('p0', at(0, 0))
    e.mapGuess('p0', at(48.85, 2.35))
    expect(e.mapGuesses.get('p0')).toEqual(at(0, 0))
  })

  it('map mode: timer resolves with whoever guessed, nobody guessing gives no card', () => {
    const e = setup(2, geo(10), { gameMode: 'map', turnSeconds: 5 })
    e.start()
    vi.advanceTimersByTime(5000)
    expect(e.phase).toBe('reveal')
    expect(e.reveal?.cardsTo).toEqual([])
  })

  it('both mode: timeline winner and map winner can differ', () => {
    const e = setup(2, geo(20), { gameMode: 'both' })
    e.start()
    const a = e.active!
    const other = e.players.find((p) => p.id !== a.id)!
    const date = e.current!.date
    const right = [...Array(a.cards.length + 1).keys()].find((s) => isCorrectSlot(a.cards, s, date))!
    e.place(a.id, right)
    e.lock(a.id)
    // the map is still open until everyone pinned (or the window ends)
    expect(e.phase).toBe('challenge')
    e.mapGuess(a.id, at(0, 0))
    e.mapGuess(other.id, at(48.8, 2.3))
    expect(e.phase).toBe('challenge') // the other player may still challenge
    vi.advanceTimersByTime(10_000)
    expect(e.phase).toBe('reveal')
    expect(e.reveal?.correct).toBe(true)
    expect([...e.reveal!.cardsTo].sort()).toEqual([a.id, other.id].sort())
  })

  it('both mode: one player winning both gets a single card', () => {
    const e = setup(2, geo(20), { gameMode: 'both' })
    e.start()
    const a = e.active!
    const before = a.cards.length
    const right = [...Array(before + 1).keys()].find((s) => isCorrectSlot(a.cards, s, e.current!.date))!
    e.place(a.id, right)
    e.lock(a.id)
    e.mapGuess(a.id, at(48.85, 2.35))
    e.mapGuess(e.players.find((p) => p.id !== a.id)!.id, at(-40, 170))
    vi.advanceTimersByTime(10_000)
    expect(e.reveal?.cardsTo).toEqual([a.id])
    expect(a.cards.length).toBe(before + 1)
  })

  it('timeline mode ignores map guesses', () => {
    const e = setup(2, geo(10))
    e.start()
    e.mapGuess('p0', at(1, 1))
    expect(e.mapGuesses.size).toBe(0)
  })
})
