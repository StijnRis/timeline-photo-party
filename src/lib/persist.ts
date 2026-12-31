import { del, delMany, get, getMany, keys, set, setMany } from 'idb-keyval'
import type { CardPub, MetaItem, Role, Settings } from './types'

/**
 * Host-side crash recovery. A reload, a crash or a sleeping laptop would otherwise end the party:
 * the session is kept in IndexedDB so the host can pick the game up again. Phones rejoin with their
 * saved token as soon as the room is back. Everything stays in this browser.
 */

const SESSION_KEY = 'snapster-host-session'
const META_PREFIX = 'snapster-meta-'
const THUMB_PREFIX = 'snapster-thumb-'
const MAX_AGE_MS = 12 * 3600_000

export interface SavedPlayer {
  id: string
  name: string
  role: Role
  token: string
  avatar: string | null
  pending: boolean
  /** missing in sessions saved before profiles were a separate step */
  ready?: boolean
  tokens: number
  photosReady: number
  cards: CardPub[]
  embeddings: ArrayBuffer[]
}

export interface SavedEngine {
  settings: Settings
  locked: boolean
  /** lightning rounds restart from the table, so only these three are kept */
  phase: 'lobby' | 'game' | 'finished'
  turnN: number
  activeId: string | null
  winnerIds: string[]
  players: SavedPlayer[]
  /** ids of the photos still in the deck (the photo of an unfinished turn goes back in) */
  deck: string[]
}

export interface SavedSession {
  v: 1
  at: number
  code: string
  identity: CryptoKeyPair
  engine: SavedEngine
  /** ids of the photo metas stored next to this record */
  metaIds: string[]
}

/** A phone photo's metadata as stored; `thumb` is the tiny preview. */
export interface SavedMeta {
  id: string
  ownerId: string
  clientId: string
  date: number | null
  hasTime: boolean
  gps: { lat: number; lon: number } | null
  hash: string
  sharp: number
  w: number
  h: number
  faces: Float32Array[]
  thumb: Blob
}

const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await fn()
  } catch {
    return fallback // private mode or storage disabled: crash recovery is a bonus, never a requirement
  }
}

export const saveSession = (s: SavedSession) => safe(() => set(SESSION_KEY, s), undefined)

export async function loadSession(now = Date.now()): Promise<SavedSession | null> {
  const s = await safe(() => get<SavedSession>(SESSION_KEY), undefined)
  if (!s || s.v !== 1 || !s.engine || !s.identity) return null
  if (now - s.at > MAX_AGE_MS || s.engine.phase === 'finished') {
    await clearSession()
    return null
  }
  return s
}

export async function clearSession() {
  await safe(async () => {
    await del(SESSION_KEY)
    const mine = (await keys()).filter((k): k is string => typeof k === 'string' && (k.startsWith(THUMB_PREFIX) || k.startsWith(META_PREFIX)))
    if (mine.length) await delMany(mine)
  }, undefined)
}

export const saveMetas = (metas: SavedMeta[]) => safe(() => setMany(metas.map((m) => [META_PREFIX + m.id, m] as [string, SavedMeta])), undefined)
export const deleteMetas = (ids: string[]) => safe(() => delMany(ids.map((id) => META_PREFIX + id)), undefined)
export const loadMetas = (ids: string[]) =>
  safe(async () => (await getMany<SavedMeta>(ids.map((id) => META_PREFIX + id))).filter((m): m is SavedMeta => !!m), [] as SavedMeta[])

/** Thumbnails of folder photos that already sit on a timeline (the folder itself cannot be reopened after a reload). */
export const saveThumb = (id: string, blob: Blob) => safe(() => set(THUMB_PREFIX + id, blob), undefined)
export const loadThumb = (id: string) => safe(() => get<Blob>(THUMB_PREFIX + id), undefined)

/**
 * Phone side: the photos the host picked (file + light metadata) are kept per room, so a refreshed
 * phone can still analyse them and hand them over when they are played.
 */
const phoneKey = (code: string, id: string) => `snapster-phone-${code}-${id}`

export interface SavedPhonePhoto {
  file: File
  meta: MetaItem
}

export const savePhonePhoto = (code: string, id: string, p: SavedPhonePhoto) => safe(() => set(phoneKey(code, id), p), undefined)

export const loadPhonePhotos = (code: string) =>
  safe(async () => {
    const mine = (await keys()).filter((k): k is string => typeof k === 'string' && k.startsWith(`snapster-phone-${code}-`))
    return (await getMany<SavedPhonePhoto>(mine)).filter((p): p is SavedPhonePhoto => !!p)
  }, [] as SavedPhonePhoto[])

export const clearPhonePhotos = (code: string) =>
  safe(async () => {
    const mine = (await keys()).filter((k): k is string => typeof k === 'string' && k.startsWith(`snapster-phone-${code}-`))
    if (mine.length) await delMany(mine)
  }, undefined)
