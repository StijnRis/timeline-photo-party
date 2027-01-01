export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The year of a date, '' when there is none. */
export const fmtYear = (ms: number | null) => (ms == null ? '' : String(new Date(ms).getFullYear()))

/** A date that is exactly 1 January, midnight, is only known by its year (famous pictures): show just the year. */
export function fmtDate(ms: number | null): string {
  if (ms == null) return 'No date'
  const d = new Date(ms)
  if (d.getMonth() === 0 && d.getDate() === 1 && d.getHours() + d.getMinutes() + d.getSeconds() === 0) return String(d.getFullYear())
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

export function fmtMonth(ms: number): string {
  const d = new Date(ms)
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

export function fmtTime(ms: number): string {
  const d = new Date(ms)
  const h = d.getHours()
  const m = String(d.getMinutes()).padStart(2, '0')
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${m} ${h < 12 ? 'AM' : 'PM'}`
}

export function randomId(len = 8): string {
  const a = new Uint8Array(len)
  crypto.getRandomValues(a)
  return Array.from(a, (b) => b.toString(36).padStart(2, '0'))
    .join('')
    .slice(0, len)
}

/** `len` random decimal digits (room codes and passwords). */
export function randomDigits(len: number): string {
  const a = new Uint32Array(len)
  crypto.getRandomValues(a)
  return Array.from(a, (n) => n % 10).join('')
}

const CODE_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz'

/** 10 random digits and lowercase letters. */
export function randomRoomCode(len = 10): string {
  const a = new Uint32Array(len)
  crypto.getRandomValues(a)
  return Array.from(a, (n) => CODE_CHARS[n % CODE_CHARS.length]).join('')
}

export function normalizeCode(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** Seconds as "45 s" or "3 min". */
export function fmtSecs(sec: number): string {
  return sec >= 90 ? `${Math.round(sec / 60)} min` : `${Math.max(0, Math.round(sec))} s`
}

/** Seconds left of a job, from how far it got in how long (null while there is too little to go on). */
export function secsLeft(done: number, total: number, elapsedMs: number): number | null {
  return done >= 3 && elapsedMs > 0 ? ((total - done) * elapsedMs) / done / 1000 : null
}

/** "1 card", "2 cards" */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
