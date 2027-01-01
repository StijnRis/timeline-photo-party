import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./place', () => ({ placeName: async () => 'Utrecht, Netherlands' }))
vi.mock('./faces', () => ({
  loadHuman: async () => null,
  similarity: () => 0,
  detectFaces: async () => [],
  averageEmbedding: () => null,
  facesAvailable: () => false,
}))

// in-memory stand-in for IndexedDB so the real save/restore code path runs
const store = vi.hoisted(() => new Map<string, unknown>())
vi.mock('idb-keyval', () => ({
  get: async (k: string) => store.get(k),
  set: async (k: string, v: unknown) => void store.set(k, v),
  del: async (k: string) => void store.delete(k),
  setMany: async (e: [string, unknown][]) => e.forEach(([k, v]) => store.set(k, v)),
  getMany: async (ks: string[]) => ks.map((k) => store.get(k)),
  delMany: async (ks: string[]) => ks.forEach((k) => store.delete(k)),
  keys: async () => [...store.keys()],
}))

import { get } from 'svelte/store'
import { Engine, type Photo } from './engine'
import { HostGame } from './host'
import { loadSession } from './persist'
import { FakeHostNet, flush, memoryStorage, meta, Phone } from './testkit'
import { DEFAULT_SETTINGS } from './types'

const photo = (id: string, date: number): Photo => ({ id, date, hasTime: false, ownerId: 'a', faces: [], people: [], load: async () => new Blob(['x']) })

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', memoryStorage())
})

describe('engine save and restore', () => {
  function playing() {
    const e = new Engine(
      'ROOM01',
      () => 0.3,
      () => Date.now(),
    )
    e.settings = { ...DEFAULT_SETTINGS, startingCards: 1, cardsToWin: 4 }
    e.addPlayer({ id: 'a', name: 'Ann', role: 'player', token: 'ta', avatar: null })
    e.addPlayer({ id: 'b', name: 'Bob', role: 'player', token: 'tb', avatar: null })
    e.players[0].embeddings = [new Float32Array([1, 2, 3])]
    e.addToDeck(Array.from({ length: 10 }, (_, i) => photo(`p${i}`, Date.UTC(2000 + i * 2, 0, 1))))
    expect(e.start()).toBe(true)
    return e
  }

  it('round-trips players, cards, tokens and the deck', async () => {
    const e = playing()
    await flush()
    const saved = structuredClone(e.serialize())
    const byId = new Map([...e.deck, ...e.history.values(), e.current!].map((p) => [p.id, p]))
    const back = new Engine('ROOM01')
    back.restore(saved, (id) => byId.get(id) ?? null)
    expect(back.players.map((p) => [p.name, p.token, p.tokens, p.cards.length])).toEqual(e.players.map((p) => [p.name, p.token, p.tokens, p.cards.length]))
    expect(Array.from(back.players[0].embeddings[0])).toEqual([1, 2, 3])
    // the photo of the unfinished turn went back into the deck
    expect(back.deck).toHaveLength(e.deck.length + 1)
    expect(back.players.every((p) => !p.connected)).toBe(true)
    e.destroy()
  })

  it('waits for players, then starts a fresh turn when the first one is back', async () => {
    const e = playing()
    await flush()
    const saved = structuredClone(e.serialize())
    const byId = new Map([...e.deck, ...e.history.values(), e.current!].map((p) => [p.id, p]))
    e.destroy()
    const back = new Engine('ROOM01')
    back.restore(saved, (id) => byId.get(id) ?? null)
    expect(back.phase).toBe('turn')
    expect(back.snapshot().notice).toMatch(/restored/i)
    expect(back.current).toBeNull()
    back.setConnected('b', true)
    await flush()
    expect(back.current).not.toBeNull()
    expect(back.waiting).toBe(false)
    expect(back.phase).toBe('turn')
    back.destroy()
  })

  it('skips photos that cannot be restored', () => {
    const e = playing()
    const saved = structuredClone(e.serialize())
    const back = new Engine('ROOM01')
    back.restore(saved, () => null)
    expect(back.deck).toHaveLength(0)
    e.destroy()
  })

  it('restores a lobby and a finished game as they were', () => {
    const e = new Engine('ROOM01')
    e.addPlayer({ id: 'a', name: 'Ann', role: 'player', token: 'ta', avatar: null })
    const lobby = new Engine('ROOM01')
    lobby.restore(structuredClone(e.serialize()), () => null)
    expect(lobby.phase).toBe('lobby')
    const done = new Engine('ROOM01')
    done.restore({ ...e.serialize(), phase: 'finished', winnerIds: ['a'] }, () => null)
    expect(done.phase).toBe('finished')
    expect(done.winnerIds).toEqual(['a'])
  })
})

describe('host crash and resume', () => {
  it('brings the room back from storage and lets the phones rejoin their seats', async () => {
    const first = new HostGame('RES123', new FakeHostNet())
    first.wire()
    await first.prepareIdentity()
    first.setSettings({ requireApproval: false, password: '', startingCards: 1, cardsToWin: 3, tokens: 1 })
    // phones live in separate browsers: give each its own storage
    const stores = [memoryStorage(), memoryStorage()]
    const phones = [new Phone(first, 'c1'), new Phone(first, 'c2')]
    for (const [i, p] of phones.entries()) {
      vi.stubGlobal('localStorage', stores[i])
      p.game.start()
      p.game.join({ name: i ? 'Bob' : 'Ann', role: 'player', password: '' })
      await flush()
      p.game.onWant = (id) => p.send({ t: 'photo-data', id, data: new Uint8Array(400).buffer })
      p.send({ t: 'meta', items: Array.from({ length: 12 }, (_, k) => meta(k, i)) })
    }
    await flush()
    expect(await first.startGame()).toBe(true)
    await flush()
    const before = first.engine.snapshot()
    const fp = get(first.ui).fp
    // save happens 1.5 s after a change; the host "crashes" before that, so force the last save
    await new Promise((r) => setTimeout(r, 1700))
    first.destroy()

    const saved = await loadSession()
    expect(saved?.code).toBe('RES123')
    expect(saved?.metaIds).toHaveLength(24)

    const second = await HostGame.fromSaved(saved!, new FakeHostNet())
    second.wire()
    await second.prepareIdentity()
    expect(get(second.ui).fp).toBe(fp)
    const restored = second.engine.snapshot()
    expect(restored.players.map((p) => p.name)).toEqual(before.players.map((p) => p.name))
    expect(restored.players.every((p) => !p.connected)).toBe(true)
    expect(restored.phase).toBe('turn')
    expect(restored.deckRemaining).toBeGreaterThan(0)

    // the phones come back with the tokens they saved: same seats, same cards, game continues
    const back = [new Phone(second, 'd1', 'RES123'), new Phone(second, 'd2', 'RES123')]
    for (const [i, p] of back.entries()) {
      vi.stubGlobal('localStorage', stores[i])
      p.game.onWant = (id) => p.send({ t: 'photo-data', id, data: new Uint8Array(400).buffer })
      p.game.start()
    }
    await flush()
    await flush()
    expect(second.engine.players).toHaveLength(2)
    expect(second.engine.players.every((p) => p.connected)).toBe(true)
    expect(second.engine.players.map((p) => p.cards.length)).toEqual(before.players.map((p) => p.cards.length))
    expect(second.engine.current).not.toBeNull()
    expect(fp).toBeTruthy()
    second.destroy()
  })

  it('does not offer a finished or stale game', async () => {
    store.set('snapster-host-session', { v: 1, at: Date.now() - 13 * 3600_000, code: 'OLD111', identity: {}, engine: { phase: 'game' }, metaIds: [] })
    expect(await loadSession()).toBeNull()
    expect(store.has('snapster-host-session')).toBe(false)
  })
})
