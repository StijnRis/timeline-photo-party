import type { GameMode } from '../types'
import { mapMode } from './map'
import { timelineMode } from './timeline'
import type { ModeRules } from './types'
import { versusMode } from './versus'

export type { ModeRules, TurnInput, TurnOutcome } from './types'

/** Typed by GameMode, so adding a mode to `types.ts` fails to compile until it has rules here. */
const MODES: { [K in GameMode]: ModeRules } = { timeline: timelineMode, map: mapMode, versus: versusMode }

export const modeRules = (mode: GameMode): ModeRules => MODES[mode]
