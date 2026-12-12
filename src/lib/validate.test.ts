import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Snapshot } from './types'
import { isValidClientMsg, isValidHostMsg, publicSnapshot, safeEqual } from './validate'

const hello = { t: 'hello', token: null, name: 'A', role: 'player', password: '' }

describe('isValidClientMsg', () => {
  it('accepts well-formed messages', () => {
    expect(isValidClientMsg(hello)).toBe(true)
    expect(isValidClientMsg({ t: 'faces', embeddings: [new ArrayBuffer(8)] })).toBe(true)
    expect(isValidClientMsg({ t: 'place', slot: 2 })).toBe(true)
    const item = {
      id: 'a',
      date: 1,
      hasTime: true,
      dateSource: 'exif',
      gps: null,
      hash: 'ff00ff00ff00ff00',
      sharp: 3,
      w: 10,
      h: 10,
      faces: [],
      thumb: new ArrayBuffer(100),
    }
    expect(isValidClientMsg({ t: 'meta', items: [item] })).toBe(true)
    expect(isValidClientMsg({ t: 'photo-data', id: 'a', data: new Uint8Array(10) })).toBe(true)
    expect(isValidClientMsg({ t: 'photo-missing', id: 'a' })).toBe(true)
    expect(isValidClientMsg({ t: 'meta', items: [{ ...item, thumb: 'x' }] })).toBe(false)
  })
  it('rejects wrong types and shapes', () => {
    expect(isValidClientMsg(null)).toBe(false)
    expect(isValidClientMsg({ t: 'nope' })).toBe(false)
    expect(isValidClientMsg({ ...hello, name: 5 })).toBe(false)
    expect(isValidClientMsg({ ...hello, role: 'admin' })).toBe(false)
    expect(isValidClientMsg({ t: 'faces', embeddings: 'x' })).toBe(false)
    expect(isValidClientMsg({ t: 'faces', embeddings: [new ArrayBuffer(3)] })).toBe(false)
    expect(isValidClientMsg({ t: 'place', slot: NaN })).toBe(false)
    expect(isValidClientMsg({ t: 'photo', id: 'a', date: 1, hasTime: true, dateSource: 'exif', faces: [], data: 'x' })).toBe(false)
  })
})

describe('publicSnapshot', () => {
  it('removes the password without touching the original', () => {
    const snap = { settings: { ...DEFAULT_SETTINGS, password: 'secret' } } as Snapshot
    expect(publicSnapshot(snap).settings.password).toBe('')
    expect(snap.settings.password).toBe('secret')
  })
})

it('safeEqual', () => {
  expect(safeEqual('abc', 'abc')).toBe(true)
  expect(safeEqual('abc', 'abd')).toBe(false)
  expect(safeEqual('abc', 'ab')).toBe(false)
})

describe('isValidHostMsg', () => {
  const snap = { phase: 'lobby', code: 'ABC123', players: [], settings: {} }
  it('accepts every message the host sends', () => {
    for (const m of [
      { t: 'pong' },
      { t: 'pending' },
      { t: 'kicked' },
      { t: 'denied', reason: 'no' },
      { t: 'want', id: 'p1' },
      { t: 'meta-ack', ids: ['a', 'b'] },
      { t: 'meta-ack', ids: ['a'], refused: ['a'], limit: 20000 },
      { t: 'snap', snap },
      { t: 'welcome', playerId: 'p', token: 't', role: 'player', have: [], started: false },
      { t: 'auth-proof', pub: new ArrayBuffer(65), sig: new ArrayBuffer(64) },
    ])
      expect(isValidHostMsg(m), m.t).toBe(true)
  })

  it('rejects unknown, malformed and prototype-key messages', () => {
    for (const m of [
      null,
      'x',
      [],
      {},
      { t: 'nope' },
      { t: 'toString' },
      { t: '__proto__' },
      { t: 'snap' },
      { t: 'snap', snap: { phase: 1 } },
      { t: 'want', id: 5 },
      { t: 'welcome', role: 'admin' },
    ])
      expect(isValidHostMsg(m)).toBe(false)
    expect(isValidClientMsg({ t: 'constructor' })).toBe(false)
  })
})
