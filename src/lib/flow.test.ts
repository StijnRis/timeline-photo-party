import { beforeEach, describe, expect, it, vi } from 'vitest'
import { get } from 'svelte/store'

vi.mock('./place', () => ({ placeName: async () => 'Utrecht, Netherlands' }))
vi.mock('./faces', () => ({
  loadHuman: async () => null,
  similarity: () => 0,
  detectFaces: async () => [],
  averageEmbedding: () => null,
  facesAvailable: () => false,
}))

import { forgetRoom, lastRoom, rememberRoom } from './client'
import { HostGame } from './host'
import { FakeHostNet, flush, memoryStorage, meta, Phone } from './testkit'
import type { ClientMsg, Snapshot } from './types'

let host: HostGame

function setup(settings: Parameters<HostGame['setSettings']>[0] = {}) {
  host = new HostGame('ABC123', new FakeHostNet())
  host.wire()
  host.setSettings({ requireApproval: false, password: '', ...settings })
}

const snapOf = (p: Phone): Snapshot | null => p.game.snapshot

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
})

describe('joining', () => {
  it('welcomes a player, hands out a token and broadcasts the snapshot', async () => {
    setup()
    const a = new Phone(host, 'c1')
    a.game.start()
    a.game.join({ name: 'Ann', role: 'player', password: '' })
    await flush()
    const welcome = a.received.find((m) => m.t === 'welcome')
    expect(welcome).toMatchObject({ t: 'welcome', role: 'player', started: false })
    expect(localStorage.getItem('snapster-token-ABC123')).toBeTruthy()
    expect(snapOf(a)?.players.map((p) => p.name)).toEqual(['Ann'])
    host.destroy()
  })

  it('lets a joined phone switch between player and spectator in the lobby', async () => {
    setup()
    const a = new Phone(host, 'c1')
    a.game.start()
    a.game.join({ name: 'Ann', role: 'player', password: '' })
    await flush()
    a.game.send({ t: 'role', role: 'audience' })
    await flush()
    expect(snapOf(a)?.players[0]).toMatchObject({ role: 'audience', ready: true })
    a.game.send({ t: 'role', role: 'player' })
    await flush()
    expect(snapOf(a)?.players[0]).toMatchObject({ role: 'player', ready: false })
    host.destroy()
  })

  it('never puts the room password in a snapshot', async () => {
    setup({ password: 'secret' })
    const a = new Phone(host, 'c1')
    a.game.start()
    a.game.join({ name: 'Ann', role: 'player', password: 'secret' })
    await flush()
    expect(JSON.stringify(a.received)).not.toContain('secret')
    host.destroy()
  })

  it('denies a wrong password and keeps the phone out', async () => {
    setup({ password: 'secret' })
    const a = new Phone(host, 'c1')
    a.game.start()
    a.game.join({ name: 'Ann', role: 'player', password: 'nope' })
    await flush()
    expect(a.received.some((m) => m.t === 'denied')).toBe(true)
    expect(host.engine.players).toHaveLength(0)
    host.destroy()
  })

  it('holds a player in "pending" until the host approves', async () => {
    setup({ requireApproval: true })
    const a = new Phone(host, 'c1')
    a.game.start()
    a.game.join({ name: 'Ann', role: 'player', password: '' })
    await flush()
    expect(a.received.some((m) => m.t === 'pending')).toBe(true)
    expect(a.received.some((m) => m.t === 'welcome')).toBe(false)
    host.approve(host.engine.players[0].id, true)
    await flush()
    expect(a.received.some((m) => m.t === 'welcome')).toBe(true)
    host.destroy()
  })

  it('marks a player ready only after the profile step, spectators right away', async () => {
    setup()
    const a = new Phone(host, 'c1')
    const b = new Phone(host, 'c2')
    a.game.start()
    b.game.start()
    a.game.join({ name: 'Ann', role: 'player', password: '' })
    b.game.join({ name: 'Bob', role: 'audience', password: '' })
    await flush()
    expect(host.engine.players.map((p) => p.ready)).toEqual([false, true])
    a.game.send({ t: 'profile', avatar: null })
    await flush()
    expect(host.engine.players.map((p) => p.ready)).toEqual([true, true])
    host.destroy()
  })

  it('refuses a phone on a different build and tells it the host version', async () => {
    setup()
    const a = new Phone(host, 'c1')
    a.game.start()
    a.send({ t: 'hello', token: null, name: 'Ann', role: 'player', password: '', build: 1 })
    await flush()
    expect(a.received.some((m) => m.t === 'version')).toBe(true)
    expect(host.engine.players).toHaveLength(0)
    host.destroy()
  })

  it('ignores messages from a connection that never said hello', async () => {
    setup()
    const a = new Phone(host, 'c1')
    a.game.start()
    a.send({ t: 'place', slot: 0 })
    a.send({ t: 'meta', items: [meta(0, 1)] })
    await flush()
    expect(host.engine.players).toHaveLength(0)
    expect(a.received.some((m) => m.t === 'meta-ack')).toBe(false)
    host.destroy()
  })

  it('rebinds a reconnecting phone to its seat using the saved token', async () => {
    setup()
    const a = new Phone(host, 'c1')
    a.game.start()
    a.game.join({ name: 'Ann', role: 'player', password: '' })
    await flush()
    const id = host.engine.players[0].id
    a.destroy()
    expect(host.engine.player(id)?.connected).toBe(false)
    // same browser storage, new connection: it joins by itself and takes the same seat back
    const again = new Phone(host, 'c2')
    again.game.start()
    await flush()
    expect(host.engine.players).toHaveLength(1)
    expect(host.engine.player(id)?.connected).toBe(true)
    expect(again.received.some((m) => m.t === 'welcome')).toBe(true)
    host.destroy()
  })

  it('remembers the room for the home screen and forgets it once the game finished', async () => {
    setup()
    const a = new Phone(host, 'c1')
    a.game.start()
    a.game.join({ name: 'Ann', role: 'player', password: '' })
    await flush()
    expect(lastRoom()?.code).toBe('ABC123')
    forgetRoom('ABC123')
    expect(lastRoom()).toBeNull()
    rememberRoom('ZZZ999', 'fp')
    expect(lastRoom(Date.now() + 13 * 3600_000)).toBeNull()
    host.destroy()
  })
})

describe('a whole round over the wire', () => {
  async function twoPlayers() {
    setup({ startingCards: 1, cardsToWin: 3, turnSeconds: 30, tokens: 1 })
    const phones = [new Phone(host, 'c1'), new Phone(host, 'c2')]
    // each phone has its own storage key space: use distinct names, tokens are per room code and per browser
    for (const [i, p] of phones.entries()) {
      p.game.start()
      p.game.join({ name: i ? 'Bob' : 'Ann', role: 'player', password: '' })
      await flush()
      localStorage.removeItem('snapster-token-ABC123') // the second phone is a different browser
      p.game.onWant = (id) => p.send({ t: 'photo-data', id, data: new Uint8Array(400).buffer })
      p.game.net.send({ t: 'meta', items: Array.from({ length: 12 }, (_, k) => meta(k, i)) })
    }
    await flush()
    return phones
  }

  it('acknowledges photo metadata and counts it per player', async () => {
    const [a] = await twoPlayers()
    expect(a.received.find((m) => m.t === 'meta-ack')).toBeTruthy()
    expect(host.engine.players.map((p) => p.photosReady)).toEqual([12, 12])
    host.destroy()
  })

  it('refuses photos beyond the per-player limit and tells the phone', async () => {
    const [a] = await twoPlayers()
    for (let from = 12; from < 20_005; from += 200) {
      a.send({
        t: 'meta',
        items: Array.from({ length: Math.min(200, 20_005 - from) }, (_, k) => ({
          id: `x${from + k}`,
          date: 1_400_000_000_000 + k,
          hasTime: false,
          dateSource: 'exif' as const,
          gps: null,
        })),
      })
    }
    await flush()
    expect(host.engine.players[0].photosReady).toBe(20_000)
    const refused = a.received.flatMap((m) => (m.t === 'meta-ack' ? (m.refused ?? []) : []))
    expect(refused.length).toBe(5)
    expect(a.received.some((m) => m.t === 'meta-ack' && m.limit === 20_000)).toBe(true)
    host.destroy()
  })

  it('shows who is still uploading, with the numbers from both sides', async () => {
    const [a] = await twoPlayers()
    a.send({ t: 'progress', p: { done: 6, total: 12, sent: 12, elapsedMs: 3000, readMs: 4, running: true } })
    await flush()
    const u = Object.values(get(host.ui).uploads)
    expect(u).toHaveLength(1)
    expect(u[0]).toMatchObject({ done: 6, total: 12, sent: 12, received: 12, running: true })
    expect(u[0].hostMs).toBeGreaterThanOrEqual(0)
    host.destroy()
  })

  it('starts, fetches the photo from its owner, and lets the active player place it', async () => {
    const phones = await twoPlayers()
    expect(await host.startGame()).toBe(true)
    await flush()
    await flush()
    const snap = snapOf(phones[0])!
    expect(snap.phase).toBe('turn')
    expect(snap.locked).toBe(true)
    // the host asked an owner's phone for the full photo and the turn began once it arrived
    expect(phones.flatMap((p) => p.received).some((m) => m.t === 'want')).toBe(true)
    expect(host.engine.photoReady).toBe(true)
    const active = host.engine.active!
    const phone = phones[host.engine.players.indexOf(active)]
    // only the active player's placement counts
    const other = phones.find((p) => p !== phone)!
    other.send({ t: 'place', slot: 0 })
    expect(host.engine.slot).toBeNull()
    phone.send({ t: 'place', slot: 0 })
    phone.send({ t: 'lock' })
    await flush()
    expect(['challenge', 'reveal']).toContain(snapOf(phone)!.phase)
    host.destroy()
  })

  it('reports a phone that no longer has the photo instead of hanging', async () => {
    const phones = await twoPlayers()
    for (const p of phones) p.game.onWant = (id) => p.send({ t: 'photo-missing', id })
    await host.startGame()
    for (let i = 0; i < 3; i++) await flush()
    expect(host.engine.loadError ?? host.engine.notice).toBeTruthy()
    host.destroy()
  })

  it('takes photos without a date or place, and a date typed in later', async () => {
    const [a] = await twoPlayers()
    const item = { ...meta(20, 0), id: 'late', date: null, dateSource: null, gps: null }
    a.send({ t: 'meta', items: [item] })
    await flush()
    const stored = () => (host as unknown as { metas: { clientId: string; date: number | null }[] }).metas.find((m) => m.clientId === 'late')
    expect(stored()?.date).toBeNull()
    a.send({ t: 'meta', items: [{ ...item, date: 1_500_000_000_000, dateSource: 'manual' }] })
    await flush()
    expect(stored()?.date).toBe(1_500_000_000_000)
    host.destroy()
  })

  it('analyses picked photos while the lobby waits, so Start has nothing left to do', async () => {
    const phones = await twoPlayers()
    const bare = { ...meta(30, 0), id: 'unscanned' }
    delete bare.thumb
    phones[0].send({ t: 'meta', items: [bare] })
    await flush()
    expect(phones[0].received.some((m) => m.t === 'scan' && m.ids.includes('unscanned'))).toBe(true)
    phones[0].send({ t: 'meta', items: [{ ...meta(30, 0), id: 'unscanned' }] })
    await flush()
    expect(get(host.ui).warm.done).toBe(get(host.ui).warm.total)
    host.destroy()
  })

  it('names the town of cards, and of the photo in play only once it is revealed', async () => {
    const phones = await twoPlayers()
    for (const p of phones) p.game.onWant = (id) => p.send({ t: 'photo-data', id, data: new Uint8Array(500).buffer })
    await host.startGame()
    for (let i = 0; i < 3; i++) await flush()
    const playing = host.engine.current!.id
    expect(Object.values(snapOf(phones[0])!.places)).toContain('Utrecht, Netherlands')
    expect(snapOf(phones[0])!.places[playing]).toBeUndefined()
    host.engine.advance()
    for (let i = 0; i < 3; i++) await flush()
    expect(snapOf(phones[0])!.places[playing]).toBe('Utrecht, Netherlands')
    host.destroy()
  })

  it('plays a next round with photos nobody has seen yet', async () => {
    const phones = await twoPlayers()
    for (const p of phones) p.game.onWant = (id) => p.send({ t: 'photo-data', id, data: new Uint8Array(500).buffer })
    host.setSettings({ cardsToWin: 3 })
    await host.startGame()
    for (let i = 0; i < 3; i++) await flush()
    const seen = new Set(host.engine.shown)
    expect(seen.size).toBeGreaterThan(0)
    // fewer unseen photos than the deck size, but enough for a game: none may come back
    host.engine.endNow()
    host.playAgain()
    await host.startGame()
    const again = [...host.engine.deck.map((p) => p.id), ...host.engine.players.flatMap((p) => p.cards.map((c) => c.id))]
    expect(again.length).toBeGreaterThan(0)
    expect(again.filter((id) => seen.has(id))).toEqual([])
    host.destroy()
  })

  it('drops malformed messages without touching the game', async () => {
    const [a] = await twoPlayers()
    const before = JSON.stringify(host.engine.snapshot())
    host.net.onMessage(a.conn, { t: 'place', slot: 'x' } as unknown as ClientMsg)
    host.net.onMessage(a.conn, { t: 'nope' } as unknown as ClientMsg)
    expect(JSON.stringify(host.engine.snapshot())).toBe(before)
    host.destroy()
  })
})
