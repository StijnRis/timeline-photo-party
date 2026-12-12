export interface StatInput {
  owner: string
  date: number | null
  faces: number
  hasLocation?: boolean
  /** player ids recognised in the photo */
  people: string[]
}

export interface PhotoStats {
  total: number
  dated: number
  undated: number
  withFaces: number
  withLocation: number
  minDate: number | null
  maxDate: number | null
  byYear: { year: number; count: number }[]
  /** photos over time, bucketed by day, month or year depending on the span */
  byPeriod: { label: string; short: string; count: number }[]
  periodUnit: PeriodUnit
  bySource: Record<string, { count: number; dated: number; faces: number; minDate: number | null; maxDate: number | null }>
  appearances: Record<string, number>
}

export type PeriodUnit = 'day' | 'month' | 'year'
const DAY = 86400000

/** Pick a bucket size from the date span: days for ~2 months or less, months for up to ~3 years, else years. */
export function periodUnit(min: number, max: number): PeriodUnit {
  const span = max - min
  return span <= 62 * DAY ? 'day' : span <= 3 * 365 * DAY ? 'month' : 'year'
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function buildPeriods(dates: number[]): { unit: PeriodUnit; buckets: { label: string; short: string; count: number }[] } {
  if (!dates.length) return { unit: 'year', buckets: [] }
  const unit = periodUnit(Math.min(...dates), Math.max(...dates))
  const key = (t: number) => {
    const d = new Date(t)
    return unit === 'year'
      ? d.getFullYear()
      : unit === 'month'
        ? d.getFullYear() * 12 + d.getMonth()
        : Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / DAY)
  }
  const counts = new Map<number, number>()
  for (const t of dates) counts.set(key(t), (counts.get(key(t)) ?? 0) + 1)
  const ks = [...counts.keys()]
  const buckets: { label: string; short: string; count: number }[] = []
  for (let k = Math.min(...ks); k <= Math.max(...ks); k++) {
    let label: string
    let short: string
    if (unit === 'year') {
      label = String(k)
      short = label
    } else if (unit === 'month') {
      const y = Math.floor(k / 12)
      const m = k % 12
      label = `${MON[m]} ${y}`
      short = m === 0 ? String(y) : MON[m][0]
    } else {
      const d = new Date(k * DAY + 12 * 3600000)
      label = `${d.getDate()} ${MON[d.getMonth()]}`
      short = String(d.getDate())
    }
    buckets.push({ label, short, count: counts.get(k) ?? 0 })
  }
  return { unit, buckets }
}

/** Compact span text: "5 Jun 2024", "5 → 9 Jun 2024", "Jan → Mar 2024", "Mar 2019 → Jun 2024", "2015 → 2024". */
export function fmtSpan(min: number, max: number): string {
  const a = new Date(min)
  const b = new Date(max)
  const unit = periodUnit(min, max)
  const full = (d: Date) => `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`
  if (unit === 'year') return a.getFullYear() === b.getFullYear() ? String(a.getFullYear()) : `${a.getFullYear()} → ${b.getFullYear()}`
  if (unit === 'month') {
    if (a.getFullYear() === b.getFullYear())
      return a.getMonth() === b.getMonth() ? `${MON[a.getMonth()]} ${a.getFullYear()}` : `${MON[a.getMonth()]} → ${MON[b.getMonth()]} ${a.getFullYear()}`
    return `${MON[a.getMonth()]} ${a.getFullYear()} → ${MON[b.getMonth()]} ${b.getFullYear()}`
  }
  if (a.toDateString() === b.toDateString()) return full(a)
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) return `${a.getDate()} → ${b.getDate()} ${MON[a.getMonth()]} ${a.getFullYear()}`
  return a.getFullYear() === b.getFullYear()
    ? `${a.getDate()} ${MON[a.getMonth()]} → ${b.getDate()} ${MON[b.getMonth()]} ${a.getFullYear()}`
    : `${full(a)} → ${full(b)}`
}

export function computeStats(items: StatInput[]): PhotoStats {
  const byYear = new Map<number, number>()
  const bySource: PhotoStats['bySource'] = {}
  const appearances: Record<string, number> = {}
  let dated = 0
  const allDates: number[] = []
  let withFaces = 0
  let withLocation = 0
  let minDate: number | null = null
  let maxDate: number | null = null
  for (const it of items) {
    const src = (bySource[it.owner] ??= { count: 0, dated: 0, faces: 0, minDate: null, maxDate: null })
    src.count++
    if (it.faces > 0) {
      withFaces++
      src.faces++
    }
    if (it.hasLocation) withLocation++
    for (const p of it.people) appearances[p] = (appearances[p] ?? 0) + 1
    if (it.date != null) {
      dated++
      allDates.push(it.date)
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
  const per = buildPeriods(allDates)
  return {
    byPeriod: per.buckets,
    periodUnit: per.unit,
    total: items.length,
    dated,
    undated: items.length - dated,
    withFaces,
    withLocation,
    minDate,
    maxDate,
    byYear: out,
    bySource,
    appearances,
  }
}
