import { describe, expect, it } from 'vitest'
import { computeStats, fmtSpan } from './stats'

const D = (y: number) => new Date(y, 5, 1).getTime()

describe('computeStats', () => {
  it('summarises photos per year, source and person', () => {
    const s = computeStats([
      { owner: 'a', date: D(2018), faces: 2, hasLocation: true, people: ['a', 'b'] },
      { owner: 'a', date: D(2020), faces: 0, people: [] },
      { owner: 'b', date: null, faces: 1, people: ['b'] },
      { owner: 'library', date: D(2018), faces: 1, people: ['a'] },
    ])
    expect(s.total).toBe(4)
    expect(s.dated).toBe(3)
    expect(s.undated).toBe(1)
    expect(s.withFaces).toBe(3)
    expect(s.withLocation).toBe(1)
    expect(s.byYear).toEqual([
      { year: 2018, count: 2 },
      { year: 2019, count: 0 },
      { year: 2020, count: 1 },
    ])
    expect(s.bySource.a.count).toBe(2)
    expect(s.bySource.library.count).toBe(1)
    expect(s.appearances).toEqual({ a: 2, b: 2 })
  })
  it('handles empty input', () => {
    const s = computeStats([])
    expect(s.total).toBe(0)
    expect(s.byYear).toEqual([])
  })
})

describe('dynamic periods', () => {
  const T = (y: number, m: number, d: number) => new Date(y, m, d).getTime()
  const mk = (date: number) => ({ owner: 'a', date, faces: 0, people: [] })
  it('uses days for a short span', () => {
    const s = computeStats([mk(T(2024, 5, 5)), mk(T(2024, 5, 5)), mk(T(2024, 5, 7))])
    expect(s.periodUnit).toBe('day')
    expect(s.byPeriod.map((b) => b.count)).toEqual([2, 0, 1])
    expect(fmtSpan(T(2024, 5, 5), T(2024, 5, 7))).toBe('5 → 7 Jun 2024')
  })
  it('uses months for a mid span and years for a long one', () => {
    const m = computeStats([mk(T(2024, 0, 10)), mk(T(2024, 2, 20))])
    expect(m.periodUnit).toBe('month')
    expect(m.byPeriod.length).toBe(3)
    expect(fmtSpan(T(2024, 0, 10), T(2024, 2, 20))).toBe('Jan → Mar 2024')
    expect(computeStats([mk(T(2015, 0, 1)), mk(T(2024, 0, 1))]).periodUnit).toBe('year')
    expect(fmtSpan(T(2015, 0, 1), T(2024, 0, 1))).toBe('2015 → 2024')
  })
})
