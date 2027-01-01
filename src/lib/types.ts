export type PhotoMode = 'mixed' | 'never-self' | 'always-self'

/**
 * timeline: place the photo on your timeline by date.
 * map: your cards sit on a map; your pin must be closer to the real spot than all of them.
 * versus: everybody pins at once and the closest pin wins the card.
 */
export type GameMode = 'timeline' | 'map' | 'versus'

export interface LatLon {
  lat: number
  lon: number
}

export interface Settings {
  gameMode: GameMode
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
  /** play with famous paintings and photographs from Wikimedia Commons instead of the players' own photos */
  famous: boolean
  allowAudience: boolean
  /** the big screen moves on by itself after each reveal */
  autoAdvance: boolean
  requireApproval: boolean
  password: string
}

export const DEFAULT_SETTINGS: Settings = {
  gameMode: 'timeline',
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
  famous: false,
  allowAudience: true,
  autoAdvance: false,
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
  /** null when the photo has no date (map modes can still play it) */
  date: number | null
  hasTime: boolean
  /** where the photo was taken (map modes) */
  gps?: LatLon | null
}

/** Quick-scan progress reported by a phone. */
export interface UploadProgress {
  done: number
  total: number
  /** photos handed to the connection so far */
  sent: number
  /** time since the scan started */
  elapsedMs: number
  /** average time to read one file header (the phone's share of the work) */
  readMs: number
  running: boolean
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
  /** the player finished their profile (selfies); spectators are ready as soon as they are let in */
  ready: boolean
}

export interface MapReveal extends LatLon {
  /** every guess, closest first */
  guesses: { id: string; lat: number; lon: number; km: number }[]
  winnerId: string | null
  /** map mode: distance of the closest card the player already had (the pin had to beat it) */
  nearestCardKm: number | null
}

export interface RevealPub {
  photoId: string
  date: number | null
  hasTime: boolean
  correct: boolean
  /** player that received the card, if any */
  awardedTo: string | null
  stolen: boolean
  faces: string[]
  ownerId: string | null
  slot: number | null
  /** everybody who received the card (timeline winner and/or closest pin) */
  cardsTo: string[]
  map: MapReveal | null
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
  /** the host is analysing the photo folder before the first turn: phones show the rules */
  preparing: boolean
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
    /** versus: players that locked in a map guess (the guess itself stays secret) */
    guessed: string[]
    /** map: the active player's locked pin */
    pin: LatLon | null
    votes: number[]
  }
  reveal: RevealPub | null
  lightning: null | { timerMs: number | null; contenders: string[]; guessed: string[]; reveal: LightningReveal | null }
  winnerIds: string[]
  notice: string | null
  /** town by photo id, for the cards on the table and the revealed photo (filled in by the host) */
  places: Record<string, string>
}

// ---- wire protocol -------------------------------------------------------

export interface MetaItem {
  id: string
  date: number | null
  hasTime: boolean
  dateSource: 'exif' | 'manual' | 'file' | null
  /** where it was taken (EXIF GPS), needed for the map modes */
  gps?: LatLon | null
  /** The details below are left out in the first quick scan and sent only for photos the host picked. */
  hash?: string
  sharp?: number
  w?: number
  h?: number
  faces?: ArrayBuffer[]
  /** tiny JPEG preview (about 256 px) */
  thumb?: ArrayBuffer
}

export type ClientMsg =
  | { t: 'hello'; token: string | null; name: string; role: Role; password: string; /** build of the phone, the host refuses a different one */ build: number }
  /** sent once the player is let in and has set up their profile */
  | { t: 'profile'; avatar: string | null }
  /** switch between player and spectator (lobby only); a player then sets up the profile again */
  | { t: 'role'; role: Role }
  | { t: 'faces'; embeddings: ArrayBuffer[] }
  /** date and place of every photo, plus a tiny preview for the ones the host asked to scan; the full image is only sent when it is played */
  | { t: 'meta'; items: MetaItem[] }
  | { t: 'photo-data'; id: string; data: ArrayBuffer }
  | { t: 'photo-missing'; id: string }
  | { t: 'place'; slot: number }
  | { t: 'mapguess'; lat: number; lon: number }
  | { t: 'lock' }
  | { t: 'challenge'; slot: number }
  | { t: 'vote'; slot: number }
  | { t: 'react'; emoji: string }
  | { t: 'guess'; year: number }
  /** how far the quick scan of the phone's photos is, for the host's "still uploading" list and diagnostics */
  | { t: 'progress'; p: UploadProgress }
  | { t: 'ping' }
  | { t: 'auth'; nonce: ArrayBuffer }

export type HostMsg =
  | { t: 'auth-proof'; pub: ArrayBuffer; sig: ArrayBuffer }
  | { t: 'welcome'; playerId: string; token: string; role: Role; have: string[]; started: boolean }
  | { t: 'pending' }
  | { t: 'denied'; reason: string }
  /** the phone runs a different build than the host: nobody gets in until both are refreshed */
  | { t: 'version'; build: number }
  | { t: 'kicked' }
  | { t: 'snap'; snap: Snapshot }
  | { t: 'meta-ack'; ids: string[]; refused?: string[]; limit?: number }
  | { t: 'want'; id: string }
  /** the photos picked for the game: answer with a full 'meta' (hash, sharpness, size, preview and, if asked, faces) for these; everything else is never analysed */
  | { t: 'scan'; ids: string[]; faces: boolean }
  | { t: 'pong' }
