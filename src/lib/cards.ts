import type { CardPub } from './types'

/** A slot is an insertion index 0..cards.length into a date-sorted timeline. */
export function isCorrectSlot(cards: { date: number | null }[], slot: number, date: number | null): boolean {
  if (date == null) return false
  const prev = cards[slot - 1]
  const next = cards[slot]
  return (prev?.date == null || prev.date <= date) && (next?.date == null || date <= next.date)
}

/** Oldest first, cards without a date last. */
export function sortCards(cards: CardPub[]): CardPub[] {
  const key = (c: CardPub) => c.date ?? Number.MAX_SAFE_INTEGER
  return cards.slice().sort((a, b) => key(a) - key(b))
}
