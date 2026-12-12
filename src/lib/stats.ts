export interface StatInput {
  owner: string
  date: number | null
  faces: number
  /** player ids recognised in the photo */
  people: string[]
}

export interface PhotoStats {
  total: number
  dated: number
  undated: number
  withFaces: number
  minDate: number | null
  maxDate: number | null
  byYear: { year: number; count: number }[]
  bySource: Record<string, { count: number; dated: number; faces: number; minDate: number | null; maxDate: number | null }>
  appearances: Record<string, number>
}

export function computeStats(items: StatInput[]): PhotoStats {
  const byYear = new Map<number, number>()
  const bySource: PhotoStats['bySource'] = {}
  const appearances: Record<string, number> = {}
  let dated = 0
  let withFaces = 0
  let minDate: number | null = null
  let maxDate: number | null = null
  for (const it of items) {
    const src = (bySource[it.owner] ??= { count: 0, dated: 0, faces: 0, minDate: null, maxDate: null })
    src.count++
    if (it.faces > 0) {
      withFaces++
      src.faces++
    }
    for (const p of it.people) appearances[p] = (appearances[p] ?? 0) + 1
    if (it.date != null) {
      dated++
      src.dated++
      const y = new Date(it.date).getFullYear()
      byYear.set(y, (byYear.get(y) ?? 0) + 1)
      minDate = minDate == null ? it.date : Math.min(minDate, it.date)
      maxDate = maxDate == null ? it.date : Math.max(maxDate, it.date)
      src.minDate = src.minDate == null ? it.date : Math.min(src.minDate, it.date)
      src.maxDate = src.maxDate == null ? it.date : Math.max(src.maxDate, it.date)
    }
  }
  const years = [...byYear.keys()]
  const out: { year: number; count: number }[] = []
  if (years.length) for (let y = Math.min(...years); y <= Math.max(...years); y++) out.push({ year: y, count: byYear.get(y) ?? 0 })
  return { total: items.length, dated, undated: items.length - dated, withFaces, minDate, maxDate, byYear: out, bySource, appearances }
}
