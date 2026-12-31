import { fmtYear } from './format'
import { fmtKm } from './geo'
import type { CardPub, LatLon, MapReveal, PlayerPub } from './types'

/** A labelled dot on a map. */
export interface MapMarker extends LatLon {
  label: string
  color: string
  /** the real location */
  truth?: boolean
}

export const PIN_COLOR = '#f0a23b'
const CARD_COLOR = '#8a847a'
const PALETTE = [PIN_COLOR, '#5aa9e6', '#4cc38a', '#e5484d', '#b48ead', '#e0c75a', '#4fb8b0', '#c9c3b8']

/** The same colour for a player on every screen: by their seat. */
function playerColor(players: PlayerPub[], id: string): string {
  const seated = players.filter((p) => p.role === 'player' && !p.pending)
  return PALETTE[
    Math.max(
      0,
      seated.findIndex((p) => p.id === id),
    ) % PALETTE.length
  ]
}

/** A player's cards on the map (map mode). `except` hides the card that was just won. */
export const cardMarkers = (cards: CardPub[], except?: string): MapMarker[] =>
  cards.flatMap((c) => (c.gps && c.id !== except ? [{ ...c.gps, label: fmtYear(c.date), color: CARD_COLOR }] : []))

/** After a turn: every guess and the real spot. */
export const revealMarkers = (map: MapReveal, players: PlayerPub[]): MapMarker[] => [
  ...map.guesses.map((g) => ({
    lat: g.lat,
    lon: g.lon,
    color: playerColor(players, g.id),
    label: `${players.find((p) => p.id === g.id)?.name ?? '?'} · ${fmtKm(g.km)}`,
  })),
  { lat: map.lat, lon: map.lon, color: PIN_COLOR, label: 'Here', truth: true },
]
