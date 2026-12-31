import { describe, expect, it } from 'vitest'
import { modeRules } from './modes'
import type { TurnInput } from './modes'
import type { CardPub } from './types'

const card = (id: string, date: number, gps?: { lat: number; lon: number }): CardPub => ({ id, date, hasTime: false, gps: gps ?? null })
const input = (over: Partial<TurnInput>): TurnInput => ({
  activeCards: [],
  activeId: 'a',
  photo: { date: 0 },
  slot: null,
  pin: null,
  challenges: [],
  guesses: new Map(),
  ...over,
})

describe('mode rules', () => {
  it('describes each mode', () => {
    expect(modeRules('timeline')).toMatchObject({ needs: 'date', simultaneous: false })
    expect(modeRules('map')).toMatchObject({ needs: 'location', simultaneous: false })
    expect(modeRules('versus')).toMatchObject({ needs: 'location', simultaneous: true })
    expect(modeRules('versus').startingCards({ startingCards: 3 } as never)).toBe(0)
  })

  describe('timeline', () => {
    const cards = [card('x', 100), card('y', 200)]
    it('awards a correct placement', () => {
      const r = modeRules('timeline').resolve(input({ activeCards: cards, photo: { date: 150 }, slot: 1 }))
      expect(r).toMatchObject({ correct: true, awardedTo: 'a', stolen: false, slot: 1 })
    })
    it('lets the first correct challenger steal a miss', () => {
      const r = modeRules('timeline').resolve(
        input({
          activeCards: cards,
          photo: { date: 150 },
          slot: 0,
          challenges: [
            { id: 'b', slot: 2 },
            { id: 'c', slot: 1 },
          ],
        }),
      )
      expect(r).toMatchObject({ correct: false, awardedTo: 'c', stolen: true })
      expect(r.challengerResults.map((c) => c.correct)).toEqual([false, true])
    })
    it('awards nothing when everybody misses or nobody placed', () => {
      expect(modeRules('timeline').resolve(input({ activeCards: cards, photo: { date: 150 }, slot: null })).awardedTo).toBeNull()
    })
  })

  describe('map', () => {
    const truth = { lat: 52, lon: 5 }
    const near = { lat: 52.1, lon: 5 }
    const far = { lat: 10, lon: 100 }
    it('is right when the pin beats every card the player already has', () => {
      const r = modeRules('map').resolve(input({ activeCards: [card('x', 0, far)], photo: { date: 0, gps: truth }, pin: near }))
      expect(r).toMatchObject({ correct: true, awardedTo: 'a' })
      expect(r.map?.nearestCardKm).toBeGreaterThan(1000)
    })
    it('lets the closest successful challenger steal', () => {
      const guesses = new Map([
        ['b', { lat: 52.5, lon: 5 }],
        ['c', near],
      ])
      const r = modeRules('map').resolve(
        input({
          activeCards: [card('x', 0, near)],
          photo: { date: 0, gps: truth },
          pin: far,
          challenges: [
            { id: 'b', slot: -1 },
            { id: 'c', slot: -1 },
          ],
          guesses,
        }),
      )
      expect(r.correct).toBe(false)
      // 'near' is exactly as close as the existing card, so it does not beat it; the farther pin does not either
      expect(r.awardedTo).toBeNull()
      const r2 = modeRules('map').resolve(
        input({
          activeCards: [card('x', 0, far)],
          photo: { date: 0, gps: truth },
          pin: far,
          challenges: [
            { id: 'b', slot: -1 },
            { id: 'c', slot: -1 },
          ],
          guesses,
        }),
      )
      expect(r2).toMatchObject({ awardedTo: 'c', stolen: true })
    })
    it('does nothing for a photo without a location', () => {
      expect(modeRules('map').resolve(input({ pin: near })).map).toBeNull()
    })
  })

  describe('versus', () => {
    it('gives the card to the closest pin and lists every guess closest first', () => {
      const truth = { lat: 0, lon: 0 }
      const guesses = new Map([
        ['a', { lat: 20, lon: 0 }],
        ['b', { lat: 1, lon: 0 }],
        ['c', { lat: 5, lon: 0 }],
      ])
      const r = modeRules('versus').resolve(input({ photo: { date: 0, gps: truth }, guesses }))
      expect(r.awardedTo).toBe('b')
      expect(r.map?.guesses.map((g) => g.id)).toEqual(['b', 'c', 'a'])
    })
    it('awards nothing when nobody pinned', () => {
      expect(modeRules('versus').resolve(input({ photo: { date: 0, gps: { lat: 0, lon: 0 } } })).awardedTo).toBeNull()
    })
  })
})
