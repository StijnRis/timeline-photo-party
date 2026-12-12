import { isCorrectSlot } from '../cards'
import type { ModeRules } from './types'

/** Place the photo in the right gap of your timeline; a correct challenger steals a missed card. */
export const timelineMode: ModeRules = {
  id: 'timeline',
  needsGps: false,
  simultaneous: false,
  startingCards: (s) => s.startingCards,
  resolve({ activeCards, activeId, photo, slot, challenges }) {
    const correct = slot != null && isCorrectSlot(activeCards, slot, photo.date)
    const challengerResults = challenges.map((c) => ({ ...c, correct: isCorrectSlot(activeCards, c.slot, photo.date) }))
    let awardedTo: string | null = null
    let stolen = false
    if (correct) awardedTo = activeId
    else {
      const thief = challengerResults.find((r) => r.correct)
      if (thief) {
        awardedTo = thief.id
        stolen = true
      }
    }
    return { correct, awardedTo, stolen, challengerResults, map: null, slot }
  },
}
