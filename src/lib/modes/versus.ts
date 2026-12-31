import { distanceKm } from '../geo'
import type { ModeRules } from './types'

/** Everybody pins at once; the closest pin wins the card. No personal board. */
export const versusMode: ModeRules = {
  id: 'versus',
  needs: 'location',
  simultaneous: true,
  startingCards: () => 0,
  resolve({ photo, guesses: pins }) {
    const gps = photo.gps
    if (!gps) return { correct: false, awardedTo: null, stolen: false, challengerResults: [], map: null, slot: null }
    const guesses = [...pins].map(([id, g]) => ({ id, ...g, km: distanceKm(g, gps) })).sort((x, y) => x.km - y.km)
    const winnerId = guesses[0]?.id ?? null
    return { correct: false, awardedTo: winnerId, stolen: false, challengerResults: [], map: { ...gps, guesses, winnerId, nearestCardKm: null }, slot: null }
  },
}
