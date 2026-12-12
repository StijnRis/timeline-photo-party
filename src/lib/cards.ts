import type { CardPub } from './types'

/** A slot is an insertion index 0..cards.length into a date-sorted timeline. */
export function isCorrectSlot(cards: { date: number }[], slot: number, date: number): boolean {
  const prev = cards[slot - 1]
  const next = cards[slot]
  return (prev === undefined || prev.date <= date) && (next === undefined || date <= next.date)
}

export function sortCards(cards: CardPub[]): CardPub[] {
  return cards.slice().sort((a, b) => a.date - b.date)
}
