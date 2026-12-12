import type { CardPub, LatLon, LightningReveal, MapReveal, Phase, PlayerPub, RevealPub, Role, Settings, Snapshot } from './types'
import { distanceKm } from './geo'
import { DEFAULT_SETTINGS } from './types'

export interface Photo {
  id: string
  date: number
  hasTime: boolean
  ownerId: string | null
  /** where it was taken (only known when the photo had GPS metadata) */
  gps?: LatLon | null
  /** id the uploading phone knows this photo by */
  clientId?: string
  /** face embeddings found in the photo (stay on the presenter) */
  faces: Float32Array[]
  /** player ids recognised in the photo */
  people: string[]
  /** returns the image bytes for display on the big screen */
  load: () => Promise<Blob>
}

export interface EnginePlayer extends PlayerPub {
  token: string
  avatar: string | null
  embeddings: Float32Array[]
}

const DAY = 86_400_000

/** A slot is an insertion index 0..cards.length into a date-sorted timeline. */
export function isCorrectSlot(cards: { date: number }[], slot: number, date: number): boolean {
  const prev = cards[slot - 1]
  const next = cards[slot]
  return (prev === undefined || prev.date <= date) && (next === undefined || date <= next.date)
}

export function sortCards(cards: CardPub[]): CardPub[] {
  return cards.slice().sort((a, b) => a.date - b.date)
}

export class Engine {
  phase: Phase = 'lobby'
  code: string
  locked = false
  settings: Settings = { ...DEFAULT_SETTINGS }
  players: EnginePlayer[] = []
  deck: Photo[] = []
  current: Photo | null = null
  turnN = 0
  activeId: string | null = null
  slot: number | null = null
  slotLocked = false
  challenges: { id: string; slot: number }[] = []
  mapGuesses = new Map<string, LatLon>()
  votes = new Map<string, number>()
  reveal: RevealPub | null = null
  winnerIds: string[] = []
  notice: string | null = null
  /** cards shown on the big screen: id -> photo (kept for thumbnails) */
  history = new Map<string, Photo>()

  private lightningContenders: string[] = []
  private lightningGuesses = new Map<string, number>()
  private lightningReveal: LightningReveal | null = null
  private lightningPhoto: Photo | null = null
  private timerEnd: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private pendingEnd = false

  onChange: () => void = () => {}

  constructor(
    code: string,
    private rng: () => number = Math.random,
    private now: () => number = () => Date.now(),
  ) {
    this.code = code
  }

  // ---- players ----------------------------------------------------------
  addPlayer(p: { id: string; name: string; role: Role; token: string; avatar: string | null; pending?: boolean }): EnginePlayer {
    const player: EnginePlayer = {
      id: p.id,
      name: p.name.trim().slice(0, 20) || 'Player',
      role: p.role,
      connected: true,
      cards: [],
      tokens: this.settings.tokens,
      photosReady: 0,
      pending: !!p.pending,
      token: p.token,
      avatar: p.avatar,
      embeddings: [],
    }
    this.players.push(player)
    this.changed()
    return player
  }

  player(id: string): EnginePlayer | undefined {
    return this.players.find((p) => p.id === id)
  }

  playerByToken(token: string): EnginePlayer | undefined {
    return this.players.find((p) => p.token === token)
  }

  removePlayer(id: string) {
    this.players = this.players.filter((p) => p.id !== id)
    this.votes.delete(id)
    this.changed()
  }

  setConnected(id: string, connected: boolean) {
    const p = this.player(id)
    if (p && p.connected !== connected) {
      p.connected = connected
      this.changed()
    }
  }

  get usesTimeline(): boolean {
    return this.settings.gameMode !== 'map'
  }

  get usesMap(): boolean {
    return this.settings.gameMode !== 'timeline'
  }

  /** Cards dealt at the start: only meaningful when there is a timeline to place on. */
  private get startCards(): number {
    return this.usesTimeline ? this.settings.startingCards : 0
  }

  get active(): EnginePlayer | undefined {
    return this.activeId ? this.player(this.activeId) : undefined
  }

  private get seated(): EnginePlayer[] {
    return this.players.filter((p) => p.role === 'player' && !p.pending)
  }

  // ---- game flow ---------------------------------------------------------
  addToDeck(photos: Photo[]) {
    this.deck.push(...photos)
    this.changed()
  }

  start(): boolean {
    if (this.phase !== 'lobby') return false
    const seated = this.seated
    if (seated.length < 1 || this.deck.length < seated.length * this.startCards + 1) return false
    for (const p of seated) {
      p.tokens = this.settings.tokens
      p.cards = []
      for (let i = 0; i < this.startCards; i++) {
        const photo = this.takeAnchor(p)
        if (!photo) break
        p.cards.push({ id: photo.id, date: photo.date, hasTime: photo.hasTime })
        this.history.set(photo.id, photo)
      }
      p.cards = sortCards(p.cards)
    }
    this.locked = true
    this.turnN = 0
    this.activeId = null
    this.nextTurn()
    return true
  }

  private takeAnchor(p: EnginePlayer): Photo | null {
    if (!this.deck.length) return null
    const gap = this.settings.minGapDays * DAY
    const notSelf = this.deck.filter((x) => !x.people.includes(p.id) && x.ownerId !== p.id)
    const fits = (x: Photo) => !p.cards.some((c) => Math.abs(c.date - x.date) < gap)
    const pool = [notSelf.filter(fits), notSelf, this.deck].find((l) => l.length) as Photo[]
    return this.takeFromDeck(pool[Math.floor(this.rng() * pool.length)])
  }

  private takeFromDeck(photo: Photo): Photo {
    this.deck = this.deck.filter((x) => x !== photo)
    return photo
  }

  private pickPhoto(a: EnginePlayer): Photo | null {
    if (!this.deck.length) return null
    const gap = this.settings.minGapDays * DAY
    const isSelf = (p: Photo) => p.people.includes(a.id) || (!a.embeddings.length && p.ownerId === a.id)
    const isOwn = (p: Photo) => isSelf(p) || p.ownerId === a.id
    const fits = (p: Photo) => !a.cards.some((c) => Math.abs(c.date - p.date) < gap)
    let wantSelf: boolean | null
    switch (this.settings.photoMode) {
      case 'always-self':
        wantSelf = true
        break
      case 'never-self':
        wantSelf = false
        break
      default:
        wantSelf = this.rng() < 0.4 ? true : null
    }
    const byMode = (p: Photo) => (wantSelf === true ? isSelf(p) : wantSelf === false ? !isOwn(p) : true)
    const tiers = [
      this.deck.filter((p) => byMode(p) && fits(p)),
      this.deck.filter(byMode),
      this.deck.filter((p) => (wantSelf === false ? !isOwn(p) : true) && fits(p)),
      this.deck.filter((p) => (wantSelf === false ? !isOwn(p) : true)),
      this.deck,
    ]
    const idx = tiers.findIndex((l) => l.length)
    const pool = tiers[idx]
    if (this.settings.photoMode === 'always-self' && idx >= 2) this.notice = `No more photos of ${a.name}: showing a random one`
    if (this.settings.photoMode === 'never-self' && idx >= 4) this.notice = `Only photos of ${a.name} are left`
    return this.takeFromDeck(pool[Math.floor(this.rng() * pool.length)])
  }

  private nextSeat(): EnginePlayer | null {
    const seated = this.seated
    if (!seated.length) return null
    const start = seated.findIndex((p) => p.id === this.activeId)
    for (let i = 1; i <= seated.length; i++) {
      const p = seated[(start + i + seated.length) % seated.length]
      if (p.connected) return p
    }
    return null
  }

  nextTurn() {
    this.clearTimer()
    this.notice = null
    this.reveal = null
    this.challenges = []
    this.mapGuesses.clear()
    this.votes.clear()
    this.slot = null
    this.slotLocked = false
    if (this.pendingEnd) return this.finishOrLightning()
    const a = this.nextSeat()
    if (!a) {
      this.notice = 'Waiting for players to reconnect'
      this.phase = 'turn'
      this.activeId = this.activeId ?? this.seated[0]?.id ?? null
      this.current = null
      return this.changed()
    }
    this.activeId = a.id
    const photo = this.pickPhoto(a)
    if (!photo) return this.finishOrLightning()
    this.current = photo
    this.turnN++
    this.phase = 'turn'
    this.startTimer(this.settings.turnSeconds * 1000, () => (this.usesTimeline ? this.lock(a.id, true) : this.resolve()))
    this.changed()
  }

  place(pid: string, slot: number) {
    if (!this.usesTimeline || this.phase !== 'turn' || pid !== this.activeId || this.slotLocked) return
    const a = this.active
    if (!a) return
    this.slot = Math.max(0, Math.min(a.cards.length, Math.floor(slot)))
    this.changed()
  }

  /** lock in the placement. `force` is used when the timer runs out. */
  lock(pid: string, force = false) {
    if (!this.usesTimeline || this.phase !== 'turn' || pid !== this.activeId || this.slotLocked) return
    if (this.slot == null && !force) return
    this.slotLocked = true
    this.clearTimer()
    const eligible = this.challengers()
    // in "both" mode the window also stays open for players still pinning the map
    const waitForMap = this.usesMap && !this.allGuessed()
    const challengeable = eligible.length > 0 && this.settings.challengeSeconds > 0 && this.slot != null
    if (!challengeable && !waitForMap) return this.resolve()
    this.phase = 'challenge'
    this.startTimer(Math.max(this.settings.challengeSeconds, waitForMap ? 10 : 0) * 1000, () => this.resolve())
    this.changed()
  }

  /** Everybody who is playing and online has locked in a map guess. */
  private allGuessed(): boolean {
    return this.seated.every((p) => !p.connected || this.mapGuesses.has(p.id))
  }

  /** A player pins where they think the photo was taken. One guess per photo, final. */
  mapGuess(pid: string, pos: LatLon) {
    if (!this.usesMap || (this.phase !== 'turn' && this.phase !== 'challenge') || !this.current?.gps) return
    const p = this.player(pid)
    if (!p || p.role !== 'player' || p.pending || this.mapGuesses.has(pid)) return
    if (!isFinite(pos.lat) || !isFinite(pos.lon) || Math.abs(pos.lat) > 90 || Math.abs(pos.lon) > 180) return
    this.mapGuesses.set(pid, { lat: pos.lat, lon: pos.lon })
    this.maybeFinish()
    this.changed()
  }

  /** Resolve early once nothing is left to wait for. */
  private maybeFinish() {
    if (this.phase === 'turn' && !this.usesTimeline) {
      if (this.allGuessed()) this.resolve()
    } else if (this.phase === 'challenge') {
      const challengersDone = !this.challengers().some((c) => !this.challenges.some((x) => x.id === c.id))
      if (challengersDone && (!this.usesMap || this.allGuessed())) this.resolve()
    }
  }

  private challengers(): EnginePlayer[] {
    return this.seated.filter((p) => p.id !== this.activeId && p.connected && p.tokens > 0)
  }

  challenge(pid: string, slot: number) {
    if (this.phase !== 'challenge') return
    const p = this.player(pid)
    if (!p || p.role !== 'player' || pid === this.activeId || p.tokens <= 0) return
    if (this.challenges.some((c) => c.id === pid)) return
    const a = this.active
    if (!a) return
    const s = Math.max(0, Math.min(a.cards.length, Math.floor(slot)))
    if (s === this.slot) return
    p.tokens--
    this.challenges.push({ id: pid, slot: s })
    this.maybeFinish()
    this.changed()
  }

  vote(pid: string, slot: number) {
    if (!this.usesTimeline || this.phase !== 'turn' || pid === this.activeId) return
    const a = this.active
    if (!a || !this.player(pid)) return
    this.votes.set(pid, Math.max(0, Math.min(a.cards.length, Math.floor(slot))))
    this.changed()
  }

  private resolve() {
    this.clearTimer()
    const a = this.active
    const photo = this.current
    if (!a || !photo || (this.phase !== 'turn' && this.phase !== 'challenge')) return
    // timeline part
    const timeline = this.usesTimeline
    const correct = timeline && this.slot != null && isCorrectSlot(a.cards, this.slot, photo.date)
    const results = timeline ? this.challenges.map((c) => ({ ...c, correct: isCorrectSlot(a.cards, c.slot, photo.date) })) : []
    let timelineWinner: string | null = null
    let stolen = false
    if (correct) {
      timelineWinner = a.id
    } else {
      const thief = results.find((r) => r.correct)
      if (thief) {
        timelineWinner = thief.id
        stolen = true
      }
    }
    // map part: the closest pin wins
    let map: MapReveal | null = null
    if (this.usesMap && photo.gps) {
      const guesses = [...this.mapGuesses].map(([id, g]) => ({ id, ...g, km: distanceKm(g, photo.gps!) })).sort((x, y) => x.km - y.km)
      map = { ...photo.gps, guesses, winnerId: guesses[0]?.id ?? null }
    }
    const cardsTo = [...new Set([timelineWinner, map?.winnerId].filter((x): x is string => !!x))]
    for (const id of cardsTo) {
      const w = this.player(id)
      if (!w) continue
      w.cards = sortCards([...w.cards, { id: photo.id, date: photo.date, hasTime: photo.hasTime }])
      this.history.set(photo.id, photo)
      if (w.cards.length >= this.settings.cardsToWin) this.pendingEnd = true
    }
    this.reveal = {
      photoId: photo.id,
      date: photo.date,
      hasTime: photo.hasTime,
      correct,
      awardedTo: timelineWinner,
      stolen,
      faces: photo.people,
      ownerId: photo.ownerId,
      slot: timeline ? this.slot : null,
      cardsTo,
      map,
      challengerResults: results,
    }
    this.phase = 'reveal'
    this.changed()
  }

  /** Host: skip the current timer / move on. */
  advance() {
    if (this.phase === 'turn') {
      if (this.usesTimeline) this.lock(this.activeId ?? '', true)
      else this.resolve()
    } else if (this.phase === 'challenge') this.resolve()
    else if (this.phase === 'reveal') this.nextTurn()
    else if (this.phase === 'lightning') this.resolveLightning()
    else if (this.phase === 'lightning-reveal') this.afterLightning()
  }

  /** Host: skip a turn of an absent player (photo goes back to the deck). */
  skipTurn() {
    if (this.phase !== 'turn' && this.phase !== 'challenge') return
    if (this.current) this.deck.push(this.current)
    this.current = null
    this.nextTurn()
  }

  endNow() {
    this.pendingEnd = true
    this.clearTimer()
    this.finishOrLightning(true)
  }

  // ---- end / lightning -----------------------------------------------------
  private leaders(): EnginePlayer[] {
    const seated = this.seated
    const max = Math.max(0, ...seated.map((p) => p.cards.length))
    return seated.filter((p) => p.cards.length === max)
  }

  private finishOrLightning(force = false) {
    this.pendingEnd = false
    const leaders = this.leaders()
    if (leaders.length > 1 && !force && this.deck.length > 0) return this.startLightning(leaders.map((l) => l.id))
    this.finish(leaders.map((l) => l.id))
  }

  private finish(winners: string[]) {
    this.clearTimer()
    this.winnerIds = winners
    this.phase = 'finished'
    this.current = null
    this.changed()
  }

  private startLightning(ids: string[]) {
    this.lightningContenders = ids
    this.lightningGuesses.clear()
    this.lightningReveal = null
    const pool = this.deck
    const photo = this.takeFromDeck(pool[Math.floor(this.rng() * pool.length)])
    this.lightningPhoto = photo
    this.current = photo
    this.phase = 'lightning'
    this.startTimer(10_000, () => this.resolveLightning())
    this.changed()
  }

  guess(pid: string, year: number) {
    if (this.phase !== 'lightning' || !this.lightningContenders.includes(pid)) return
    this.lightningGuesses.set(pid, Math.round(year))
    if (this.lightningContenders.every((c) => this.lightningGuesses.has(c))) return this.resolveLightning()
    this.changed()
  }

  private resolveLightning() {
    const photo = this.lightningPhoto
    if (!photo || this.phase !== 'lightning') return
    this.clearTimer()
    const year = new Date(photo.date).getFullYear()
    const guesses = this.lightningContenders.map((id) => {
      const g = this.lightningGuesses.get(id)
      return { id, year: g ?? 0, diff: g === undefined ? Infinity : Math.abs(g - year) }
    })
    const best = Math.min(...guesses.map((g) => g.diff))
    const winners = best === Infinity ? this.lightningContenders : guesses.filter((g) => g.diff === best).map((g) => g.id)
    this.lightningReveal = { date: photo.date, guesses, winners }
    this.phase = 'lightning-reveal'
    this.changed()
  }

  private afterLightning() {
    const winners = this.lightningReveal?.winners ?? []
    if (winners.length === 1 || !this.deck.length) return this.finish(winners)
    this.startLightning(winners)
  }

  // ---- timers --------------------------------------------------------------
  private startTimer(ms: number, fn: () => void) {
    this.clearTimer()
    this.timerEnd = this.now() + ms
    this.timer = setTimeout(fn, ms)
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.timerEnd = null
  }

  private timerMs(): number | null {
    return this.timerEnd == null ? null : Math.max(0, this.timerEnd - this.now())
  }

  destroy() {
    this.clearTimer()
  }

  // ---- snapshot --------------------------------------------------------------
  private changed() {
    this.onChange()
  }

  snapshot(): Snapshot {
    const a = this.active
    const players: PlayerPub[] = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      connected: p.connected,
      cards: p.cards,
      tokens: p.tokens,
      photosReady: p.photosReady,
      pending: p.pending,
    }))
    const votes = a ? new Array(a.cards.length + 1).fill(0) : []
    if (a) for (const s of this.votes.values()) if (s < votes.length) votes[s]++
    const inTurn = this.phase === 'turn' || this.phase === 'challenge' || this.phase === 'reveal'
    return {
      phase: this.phase,
      code: this.code,
      locked: this.locked,
      settings: this.settings,
      players,
      deckRemaining: this.deck.length,
      turn:
        inTurn && this.activeId
          ? {
              n: this.turnN,
              activeId: this.activeId,
              slot: this.slot,
              locked: this.slotLocked,
              timerMs: this.timerMs(),
              challenges: this.challenges,
              guessed: [...this.mapGuesses.keys()],
              votes,
            }
          : null,
      reveal: this.reveal,
      lightning:
        this.phase === 'lightning' || this.phase === 'lightning-reveal'
          ? {
              timerMs: this.timerMs(),
              contenders: this.lightningContenders,
              guessed: [...this.lightningGuesses.keys()],
              reveal: this.lightningReveal,
            }
          : null,
      winnerIds: this.winnerIds,
      notice: this.notice,
    }
  }
}
