import { distanceKm } from '../geo'
import type { ModeRules } from './types'

/** Your cards sit on a map; a pin is right when it is closer to the truth than every card you already have. */
export const mapMode: ModeRules = {
  id: 'map',
  needs: 'location',
  simultaneous: false,
  startingCards: (s) => s.startingCards,
  resolve({ activeCards, activeId, photo, pin, challenges, guesses: pins }) {
    const gps = photo.gps
    if (!gps) return { correct: false, awardedTo: null, stolen: false, challengerResults: [], map: null, slot: null }
    const nearest = activeCards.reduce((m, c) => (c.gps ? Math.min(m, distanceKm(c.gps, gps)) : m), Infinity)
    const beats = (km: number) => km < nearest
    const guesses: { id: string; lat: number; lon: number; km: number }[] = []
    if (pin) guesses.push({ id: activeId, ...pin, km: distanceKm(pin, gps) })
    for (const c of challenges) {
      const g = pins.get(c.id)
      if (g) guesses.push({ id: c.id, ...g, km: distanceKm(g, gps) })
    }
    const correct = !!pin && beats(guesses[0].km)
    const challengerResults = challenges.map((c) => ({ ...c, correct: beats(guesses.find((g) => g.id === c.id)?.km ?? Infinity) }))
    let awardedTo: string | null = null
    let stolen = false
    if (correct) awardedTo = activeId
    else {
      // the closest successful challenger steals the card
      const km = (id: string) => guesses.find((g) => g.id === id)!.km
      const thief = challengerResults.filter((r) => r.correct).sort((x, y) => km(x.id) - km(y.id))[0]
      if (thief) {
        awardedTo = thief.id
        stolen = true
      }
    }
    return {
      correct,
      awardedTo,
      stolen,
      challengerResults,
      map: { ...gps, guesses, winnerId: awardedTo, nearestCardKm: isFinite(nearest) ? nearest : null },
      slot: null,
    }
  },
}
