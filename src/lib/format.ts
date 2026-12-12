const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function fmtDate(ms: number): string {
  const d = new Date(ms)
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
