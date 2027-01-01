import type { PlayerPub } from './types'

/** The players from first to last; equal cards share a rank. */
export function ranking(players: PlayerPub[]): { player: PlayerPub; rank: number }[] {
  const sorted = players.filter((p) => p.role === 'player' && !p.pending).sort((a, b) => b.cards.length - a.cards.length || b.tokens - a.tokens)
  return sorted.map((player) => ({ player, rank: 1 + sorted.filter((p) => p.cards.length > player.cards.length).length }))
}

export const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 >= 11 && n % 100 <= 13 ? 0 : n % 10] ?? 'th'}`
