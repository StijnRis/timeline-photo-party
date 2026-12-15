import { describe, expect, it } from 'vitest'
import { famousPhoto, loadFamous } from './famous'
import { fmtDate } from './format'

describe('famous pictures', () => {
  it('turns a row into a card that is only known by its year', () => {
    const p = famousPhoto(['Mona Lisa, by Leonardo da Vinci.jpg', 1503, 'Mona Lisa', 'a/a9'])
    expect(p.id).toBe('famous-Mona Lisa, by Leonardo da Vinci.jpg')
    expect(fmtDate(p.date)).toBe('1503')
    expect(p.hasTime).toBe(false)
  })

  it('still shows the full date of a normal photo', () => {
    expect(fmtDate(new Date(2020, 0, 1, 12, 30).getTime())).toBe('1 Jan 2020')
    expect(fmtDate(new Date(2021, 5, 17).getTime())).toBe('17 Jun 2021')
  })

  it('ships a big, sorted list with unique files', async () => {
    const rows = await loadFamous()
    expect(rows.length).toBeGreaterThan(1000)
    expect(new Set(rows.map((r) => r[0])).size).toBe(rows.length)
    expect(rows.every((r, i) => i === 0 || r[1] >= rows[i - 1][1])).toBe(true)
  })
})
