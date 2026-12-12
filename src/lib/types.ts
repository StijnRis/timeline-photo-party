export type PhotoMode = 'mixed' | 'never-self' | 'always-self'

export interface Settings {
  cardsToWin: number
  startingCards: number
  turnSeconds: number
  challengeSeconds: number
  tokens: number
  photoMode: PhotoMode
  /** Avoid showing photos taken within this many days of a card already on the timeline. */
  minGapDays: number
  faceThreshold: number
  /** how many photos are drawn into the game from everything that was shared */
  deckSize: number
  allowFileDates: boolean
  allowAudience: boolean
  requireApproval: boolean
  password: string
}

export const DEFAULT_SETTINGS: Settings = {
  cardsToWin: 10,
  startingCards: 1,
  turnSeconds: 30,
  challengeSeconds: 10,
  tokens: 2,
  photoMode: 'mixed',
  minGapDays: 2,
  faceThreshold: 0.5,
  deckSize: 150,
  allowFileDates: false,
  allowAudience: true,
  requireApproval: true,
  password: '',
}

export type Role = 'player' | 'audience'

export type Phase =
  | 'lobby'
  | 'turn' // active player is placing
  | 'challenge' // placement locked, others may challenge
  | 'reveal'
  | 'lightning'
  | 'lightning-reveal'
  | 'finished'

export interface CardPub {
  id: string
  date: number
  hasTime: boolean
}

export interface PlayerPub {
  id: string
  name: string
  role: Role
  connected: boolean
  cards: CardPub[]
  tokens: number
  photosReady: number
  pending: boolean
}

export interface RevealPub {
  photoId: string
  date: number
  hasTime: boolean
  correct: boolean
  /** player that received the card, if any */
  awardedTo: string | null
  stolen: boolean
  faces: string[]
  ownerId: string | null
  slot: number | null
  challengerResults: { id: string; slot: number; correct: boolean }[]
}

export interface LightningReveal {
  date: number
  guesses: { id: string; year: number; diff: number }[]
  winners: string[]
}

export interface Snapshot {
  phase: Phase
  code: string
  locked: boolean
  settings: Settings
  players: PlayerPub[]
  deckRemaining: number
  paused: boolean
  /** the photo for this turn is being fetched from a phone / disk */
  loading: boolean
  loadError: string | null
  turn: null | {
    n: number
    activeId: string
    slot: number | null
    locked: boolean
    /** ms until current timer ends (null = no timer) */
    timerMs: number | null
    challenges: { id: string; slot: number }[]
    votes: number[]
  }
  reveal: RevealPub | null
  lightning: null | { timerMs: number | null; contenders: string[]; guessed: string[]; reveal: LightningReveal | null }
  winnerIds: string[]
  notice: string | null
}

// ---- wire protocol -------------------------------------------------------

export interface MetaItem {
  id: string
  date: number
  hasTime: boolean
  dateSource: 'exif' | 'manual' | 'file'
  hash: string
  sharp: number
  w: number
  h: number
  faces: ArrayBuffer[]
  /** tiny JPEG preview (about 256 px) */
  thumb: ArrayBuffer
}

export type ClientMsg =
  | { t: 'hello'; token: string | null; name: string; role: Role; password: string; avatar: string | null }
  | { t: 'faces'; embeddings: ArrayBuffer[] }
  /** metadata + tiny preview for photos; the full image is only sent when the host asks for it */
  | { t: 'meta'; items: MetaItem[] }
  | { t: 'photo-data'; id: string; data: ArrayBuffer }
  | { t: 'photo-missing'; id: string }
  | { t: 'place'; slot: number }
  | { t: 'lock' }
  | { t: 'challenge'; slot: number }
  | { t: 'vote'; slot: number }
  | { t: 'react'; emoji: string }
  | { t: 'guess'; year: number }
  | { t: 'ping' }

export type HostMsg =
  | { t: 'welcome'; playerId: string; token: string; role: Role; have: string[]; started: boolean }
  | { t: 'pending' }
  | { t: 'denied'; reason: string }
  | { t: 'kicked' }
  | { t: 'snap'; snap: Snapshot }
  | { t: 'meta-ack'; ids: string[] }
  | { t: 'want'; id: string }
  | { t: 'pong' }
