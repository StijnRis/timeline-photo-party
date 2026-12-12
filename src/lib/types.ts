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
  photosPerPlayer: number
  faceThreshold: number
  libraryDeckSize: number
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
  photosPerPlayer: 10,
  faceThreshold: 0.55,
  libraryDeckSize: 200,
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

export type ClientMsg =
  | { t: 'hello'; token: string | null; name: string; role: Role; password: string; avatar: string | null }
  | { t: 'faces'; embeddings: ArrayBuffer[] }
  | { t: 'photo'; id: string; date: number; hasTime: boolean; dateSource: 'exif' | 'manual' | 'file'; faces: ArrayBuffer[]; data: ArrayBuffer; mime: string }
  | { t: 'photos-done'; count: number }
  | { t: 'place'; slot: number }
  | { t: 'lock' }
  | { t: 'challenge'; slot: number }
  | { t: 'vote'; slot: number }
  | { t: 'react'; emoji: string }
  | { t: 'guess'; year: number }
  | { t: 'ping' }
  | { t: 'auth'; nonce: ArrayBuffer }

export type HostMsg =
  | { t: 'auth-proof'; pub: ArrayBuffer; sig: ArrayBuffer }
  | { t: 'welcome'; playerId: string; token: string; role: Role; have: string[]; started: boolean }
  | { t: 'pending' }
  | { t: 'denied'; reason: string }
  | { t: 'kicked' }
  | { t: 'snap'; snap: Snapshot }
  | { t: 'photo-ack'; id: string }
  | { t: 'pong' }
