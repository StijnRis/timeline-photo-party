import type { CardPub, GameMode, LatLon, MapReveal, Settings } from '../types'

/** What a mode needs to know to decide a turn. Plain data, no engine internals. */
export interface TurnInput {
  /** the player whose turn it was */
  activeCards: CardPub[]
  activeId: string
  photo: { date: number | null; gps?: LatLon | null }
  /** timeline: the gap the active player chose */
  slot: number | null
  /** map: the active player's pin */
  pin: LatLon | null
  /** timeline/map challenges in the order they came in; map challenges carry slot -1 */
  challenges: { id: string; slot: number }[]
  /** map/versus: pins by player id (challengers in map mode, everybody in versus) */
  guesses: Map<string, LatLon>
}

export interface TurnOutcome {
  correct: boolean
  awardedTo: string | null
  stolen: boolean
  challengerResults: { id: string; slot: number; correct: boolean }[]
  map: MapReveal | null
  /** the gap to show on the reveal (timeline only) */
  slot: number | null
}

/** The rules that differ between the game modes; everything else (turns, timers, lightning round) is shared. */
export interface ModeRules {
  readonly id: GameMode
  /** what a photo must have to be played in this mode */
  readonly needs: 'date' | 'location'
  /** everybody acts at once instead of one active player */
  readonly simultaneous: boolean
  /** cards are dealt to a personal board at the start */
  startingCards(settings: Settings): number
  resolve(input: TurnInput): TurnOutcome
}
