import { describe, expect, it } from 'vitest'
import { computeStats } from './stats'

const D = (y: number) => new Date(y, 5, 1).getTime()

describe('computeStats', () => {
  it('summarises photos per year, source and person', () => {
    const s = computeStats([
      { owner: 'a', date: D(2018), faces: 2, people: ['a', 'b'] },
      { owner: 'a', date: D(2020), faces: 0, people: [] },
      { owner: 'b', date: null, faces: 1, people: ['b'] },
      { owner: 'library', date: D(2018), faces: 1, people: ['a'] },
    ])
    expect(s.total).toBe(4)
    expect(s.dated).toBe(3)
    expect(s.undated).toBe(1)
    expect(s.withFaces).toBe(3)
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
