import type { GameMode, LatLon } from '../types'
import { mapMode } from './map'
import { timelineMode } from './timeline'
import type { ModeRules } from './types'
import { versusMode } from './versus'

export type { ModeRules, TurnInput, TurnOutcome } from './types'

/** Typed by GameMode, so adding a mode to `types.ts` fails to compile until it has rules here. */
const MODES: { [K in GameMode]: ModeRules } = { timeline: timelineMode, map: mapMode, versus: versusMode }

export const modeRules = (mode: GameMode): ModeRules => MODES[mode]

/** Can this photo be played in this mode? The one place that decides it. */
export const playable = (rules: ModeRules, p: { date: number | null; gps?: LatLon | null }): boolean => (rules.needs === 'date' ? p.date != null : !!p.gps)
