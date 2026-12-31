import type { ClientMsg, HostMsg, Snapshot } from './types'

const MAX_EMBEDDING_BYTES = 16 * 1024
const MAX_PHOTO_BYTES = 8_000_000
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

type Rec = Record<string, unknown>
type Check = (x: Rec) => boolean

const isMeta = (it: any) =>
  it &&
  isStr(it.id, 64) &&
  (it.date === null || isNum(it.date)) &&
  typeof it.hasTime === 'boolean' &&
  (it.dateSource === null || it.dateSource === 'exif' || it.dateSource === 'manual' || it.dateSource === 'file') &&
  isGps(it.gps) &&
  // details come all together or not at all (quick scan)
  (it.thumb === undefined ||
    (isStr(it.hash, 16) && isNum(it.sharp) && isNum(it.w) && isNum(it.h) && isEmbeddings(it.faces, 12) && isBuf(it.thumb, MAX_THUMB_BYTES)))

/**
 * One checker per message type. Typing the table by the protocol unions makes the compiler
 * complain when a message type is added to `types.ts` without a validator here.
 */
const CLIENT_CHECKS: { [K in ClientMsg['t']]: Check } = {
  ping: () => true,
  lock: () => true,
  auth: (x) => isBuf(x.nonce, 16) && (x.nonce as ArrayBuffer).byteLength === 16,
  hello: (x) =>
    (x.token === null || isStr(x.token, 64)) &&
    isStr(x.name, 200) &&
    (x.role === 'player' || x.role === 'audience') &&
    isStr(x.password, 200) &&
    // a phone on an older build has no number: the host still answers it with the version popup
    (x.build === undefined || isNum(x.build)),
  role: (x) => x.role === 'player' || x.role === 'audience',
  profile: (x) => x.avatar === null || isStr(x.avatar, 30000),
  faces: (x) => isEmbeddings(x.embeddings, 6),
  meta: (x) => Array.isArray(x.items) && x.items.length <= 200 && x.items.every(isMeta),
  progress: (x) =>
    isObj(x.p) && isNum(x.p.done) && isNum(x.p.total) && isNum(x.p.sent) && isNum(x.p.elapsedMs) && isNum(x.p.readMs) && typeof x.p.running === 'boolean',
  'photo-data': (x) => isStr(x.id, 64) && isBuf(x.data, MAX_PHOTO_BYTES),
  'photo-missing': (x) => isStr(x.id, 64),
  place: (x) => isNum(x.slot),
  challenge: (x) => isNum(x.slot),
  vote: (x) => isNum(x.slot),
  mapguess: (x) => isLat(x.lat) && isLon(x.lon),
  guess: (x) => isNum(x.year),
  react: (x) => isStr(x.emoji, 32),
}

const isObj = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)

const HOST_CHECKS: { [K in HostMsg['t']]: Check } = {
  'auth-proof': (x) => isBuf(x.pub, 65) && isBuf(x.sig, 256),
  welcome: (x) =>
    isStr(x.playerId, 64) &&
    isStr(x.token, 64) &&
    (x.role === 'player' || x.role === 'audience') &&
    Array.isArray(x.have) &&
    x.have.length <= 100_000 &&
    x.have.every((i) => isStr(i, 64)) &&
    typeof x.started === 'boolean',
  scan: (x) => typeof x.faces === 'boolean' && Array.isArray(x.ids) && x.ids.length <= 100_000 && x.ids.every((i) => isStr(i, 64)),
  pending: () => true,
  denied: (x) => isStr(x.reason, 500),
  version: (x) => isNum(x.build),
  kicked: () => true,
  snap: (x) => isObj(x.snap) && isStr(x.snap.phase, 20) && isStr(x.snap.code, 20) && Array.isArray(x.snap.players) && isObj(x.snap.settings),
  'meta-ack': (x) =>
    Array.isArray(x.ids) &&
    x.ids.length <= 1000 &&
    x.ids.every((i) => isStr(i, 64)) &&
    (x.refused === undefined || (Array.isArray(x.refused) && x.refused.length <= 1000 && x.refused.every((i) => isStr(i, 64)))) &&
    (x.limit === undefined || isNum(x.limit)),
  want: (x) => isStr(x.id, 64),
  pong: () => true,
}

const knows = (checks: object, t: unknown): boolean => typeof t === 'string' && Object.prototype.hasOwnProperty.call(checks, t)

/**
 * Checks the shape of a message received from an untrusted peer, so the
 * handlers can rely on field types. Returns false for anything malformed.
 */
export function isValidClientMsg(m: unknown): m is ClientMsg {
  return isObj(m) && knows(CLIENT_CHECKS, m.t) && CLIENT_CHECKS[m.t as ClientMsg['t']](m)
}

/** Same for what a phone receives from the host (the host is verified, but a bug or a stale build must not crash the UI). */
export function isValidHostMsg(m: unknown): m is HostMsg {
  return isObj(m) && knows(HOST_CHECKS, m.t) && HOST_CHECKS[m.t as HostMsg['t']](m)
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
