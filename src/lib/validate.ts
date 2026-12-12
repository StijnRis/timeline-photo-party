import type { ClientMsg, Snapshot } from './types'

const MAX_EMBEDDING_BYTES = 16 * 1024
const MAX_PHOTO_BYTES = 4_000_000
const MAX_THUMB_BYTES = 120_000

const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isLat = (v: unknown): v is number => isNum(v) && v >= -90 && v <= 90
const isLon = (v: unknown): v is number => isNum(v) && v >= -180 && v <= 180
const isGps = (v: unknown) => v === undefined || v === null || (typeof v === 'object' && isLat((v as any).lat) && isLon((v as any).lon))
/** the data channel may deliver binary as an ArrayBuffer or as a typed-array view */
const isBuf = (v: unknown, max: number): v is ArrayBuffer => (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) && v.byteLength <= max
const isEmbeddings = (v: unknown, maxCount: number): v is ArrayBuffer[] =>
  Array.isArray(v) && v.length <= maxCount && v.every((b) => isBuf(b, MAX_EMBEDDING_BYTES) && b.byteLength % 4 === 0)

/**
 * Checks the shape of a message received from an untrusted peer, so the
 * handlers can rely on field types. Returns false for anything malformed.
 */
export function isValidClientMsg(m: unknown): m is ClientMsg {
  if (!m || typeof m !== 'object') return false
  const x = m as Record<string, unknown>
  switch (x.t) {
    case 'ping':
    case 'lock':
      return true
    case 'auth':
      return isBuf(x.nonce, 16) && (x.nonce as ArrayBuffer).byteLength === 16
    case 'hello':
      return (
        (x.token === null || isStr(x.token, 64)) &&
        isStr(x.name, 200) &&
        (x.role === 'player' || x.role === 'audience') &&
        isStr(x.password, 200) &&
        (x.avatar === null || isStr(x.avatar, 30000))
      )
    case 'faces':
      return isEmbeddings(x.embeddings, 6)
    case 'meta':
      return (
        Array.isArray(x.items) &&
        x.items.length <= 200 &&
        x.items.every((it: any) =>
          it &&
          isStr(it.id, 64) &&
          isNum(it.date) &&
          typeof it.hasTime === 'boolean' &&
          (it.dateSource === 'exif' || it.dateSource === 'manual' || it.dateSource === 'file') &&
          isGps(it.gps) &&
          isStr(it.hash, 16) &&
          isNum(it.sharp) &&
          isNum(it.w) &&
          isNum(it.h) &&
          isEmbeddings(it.faces, 12) &&
          isBuf(it.thumb, MAX_THUMB_BYTES),
        )
      )
    case 'photo-data':
      return isStr(x.id, 64) && isBuf(x.data, MAX_PHOTO_BYTES)
    case 'photo-missing':
      return isStr(x.id, 64)
    case 'place':
    case 'challenge':
    case 'vote':
      return isNum(x.slot)
    case 'mapguess':
      return isLat(x.lat) && isLon(x.lon)
    case 'guess':
      return isNum(x.year)
    case 'react':
      return isStr(x.emoji, 32)
  }
  return false
}

/** Snapshot safe to send to phones: the room password stays on the host. */
export function publicSnapshot(snap: Snapshot): Snapshot {
  return { ...snap, settings: { ...snap.settings, password: '' } }
}

/** Constant-time string comparison (length is not hidden). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
