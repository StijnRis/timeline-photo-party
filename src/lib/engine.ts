import type { SavedEngine } from './persist'
import type { LatLon, LightningReveal, Phase, PlayerPub, RevealPub, Role, Settings, Snapshot } from './types'
import { modeRules } from './modes'
import { isCorrectSlot, sortCards } from './cards'
import { DEFAULT_SETTINGS } from './types'

export interface Photo {
  id: string
  date: number | null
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
  /** returns the image bytes for display on the big screen (may fetch from a phone) */
  load: () => Promise<Blob>
  /** tiny preview for timelines; available without fetching the full photo */
  thumb?: () => Promise<Blob>
}

export interface EnginePlayer extends PlayerPub {
  token: string
  avatar: string | null
  embeddings: Float32Array[]
}

const DAY = 86_400_000
export const LIGHTNING_MS = 10_000

export { isCorrectSlot, sortCards }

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
  /** the active player's pin in map mode (challengers' pins are in mapGuesses) */
  pin: LatLon | null = null
  votes = new Map<string, number>()
  reveal: RevealPub | null = null
  winnerIds: string[] = []
  notice: string | null = null
  /** set by the host while it analyses the photo folder after Start */
  preparing = false
  /** cards shown on the big screen: id -> photo (kept for thumbnails) */
  history = new Map<string, Photo>()
  /** every photo the players have seen this game, so a next round can show others */
  shown = new Set<string>()

  private lightningContenders: string[] = []
  private lightningGuesses = new Map<string, number>()
  private lightningReveal: LightningReveal | null = null
  private timerEnd: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private pendingEnd = false
  paused = false
  /** false while the turn's photo is still being fetched */
  photoReady = false
  loadError: string | null = null
  private loadToken = 0
  private timerFn: (() => void) | null = null
  private held: { ms: number; fn: () => void } | null = null
  /** no connected player to give the turn to */
  waiting = false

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
      ready: p.role === 'audience',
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
      // everybody was away when the turn should have started: carry on now
      if (connected && this.waiting && p.role === 'player' && !p.pending) {
        this.waiting = false
        this.nextTurn()
      }
    }
  }

  get rules() {
    return modeRules(this.settings.gameMode)
  }

  /** timeline: place the photo in your timeline by date */
  get usesTimeline(): boolean {
    return this.settings.gameMode === 'timeline'
  }

  /** map: cards sit on a map; your pin must be closer to the real spot than all your cards */
  get usesCardMap(): boolean {
    return this.settings.gameMode === 'map'
  }

  /** versus: everybody pins at once, the closest pin wins */
  get versus(): boolean {
    return this.rules.simultaneous
  }

  /** Cards dealt at the start: versus has no personal board to place on. */
  private get startCards(): number {
    return this.rules.startingCards(this.settings)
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
        p.cards.push({ id: photo.id, date: photo.date, hasTime: photo.hasTime, gps: photo.gps ?? null })
        this.history.set(photo.id, photo)
        this.shown.add(photo.id)
      }
      p.cards = sortCards(p.cards)
    }
    this.locked = true
    this.turnN = 0
    this.activeId = null
    this.nextTurn()
    return true
  }

  /** too close in date to a card the player already has */
  private tooClose(p: EnginePlayer, x: Photo): boolean {
    const gap = this.settings.minGapDays * DAY
    return x.date != null && p.cards.some((c) => c.date != null && Math.abs(c.date - x.date!) < gap)
  }

  private takeAnchor(p: EnginePlayer): Photo | null {
    if (!this.deck.length) return null
    const notSelf = this.deck.filter((x) => !x.people.includes(p.id) && x.ownerId !== p.id)
    const fits = (x: Photo) => !this.tooClose(p, x)
    const pool = [notSelf.filter(fits), notSelf, this.deck].find((l) => l.length) as Photo[]
    return this.takeFromDeck(pool[Math.floor(this.rng() * pool.length)])
  }

  private takeFromDeck(photo: Photo): Photo {
    this.deck = this.deck.filter((x) => x !== photo)
    return photo
  }

  private pickPhoto(a: EnginePlayer): Photo | null {
    if (!this.deck.length) return null
    const isSelf = (p: Photo) => p.people.includes(a.id) || (!a.embeddings.length && p.ownerId === a.id)
    const isOwn = (p: Photo) => isSelf(p) || p.ownerId === a.id
    const fits = (p: Photo) => !this.tooClose(a, p)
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
    this.held = null
    this.notice = null
    this.reveal = null
    this.challenges = []
    this.mapGuesses.clear()
    this.pin = null
    this.votes.clear()
    this.slot = null
    this.slotLocked = false
    this.loadError = null
    this.waiting = false
    if (this.pendingEnd) return this.finishOrLightning()
    const a = this.nextSeat()
    if (!a) {
      this.notice = 'Waiting for players to reconnect…'
      this.waiting = true
      this.phase = 'turn'
      this.activeId = this.activeId ?? this.seated[0]?.id ?? null
      this.current = null
      this.photoReady = false
      return this.changed()
    }
    this.activeId = a.id
    const photo = this.pickPhoto(a)
    if (!photo) return this.finishOrLightning()
    this.turnN++
    this.phase = 'turn'
    this.present(photo)
  }

  /** Another photo for what is going on now: the lightning round needs a dated one, a turn one for its player. */
  private drawPhoto(): Photo | null {
    if (this.phase === 'lightning') return this.pickDated()
    return this.active ? this.pickPhoto(this.active) : null
  }

  /** Show a photo and only start the clock once it has actually arrived. */
  private present(photo: Photo, failures = 0) {
    const token = ++this.loadToken
    this.current = photo
    this.photoReady = false
    this.loadError = null
    this.changed()
    photo.load().then(
      () => {
        if (token !== this.loadToken) return
        this.photoReady = true
        this.shown.add(photo.id)
        if (this.phase === 'lightning') this.armTimer(LIGHTNING_MS, () => this.resolveLightning())
        else {
          const pid = this.activeId!
          this.armTimer(this.settings.turnSeconds * 1000, () => (this.versus ? this.resolve() : this.lock(pid, true)))
        }
        this.changed()
      },
      (e) => {
        if (token !== this.loadToken) return
        const msg = e instanceof Error ? e.message : String(e)
        const next = failures < 2 ? this.drawPhoto() : null
        if (next) {
          this.notice = `Skipped a photo that could not be loaded (${msg})`
          return this.present(next, failures + 1)
        }
        this.loadError = msg
        this.changed()
      },
    )
  }

  /** the turn or lightning round that is waiting for its photo */
  private get presenting(): boolean {
    return (this.phase === 'turn' && !!this.active) || this.phase === 'lightning'
  }

  /** Host: the photo can't be loaded. Try fetching it again. */
  retryLoad() {
    if (this.presenting && this.current && !this.photoReady) this.present(this.current)
  }

  /** Host: drop the current photo and show another one. */
  skipPhoto() {
    if (!this.presenting || this.photoReady) return
    const next = this.drawPhoto()
    if (next) return this.present(next)
    this.loadToken++
    if (this.phase === 'lightning') this.finish(this.lightningContenders)
    else this.finishOrLightning()
  }

  private get busy(): boolean {
    return this.paused || !this.photoReady
  }

  place(pid: string, slot: number) {
    if (!this.usesTimeline || this.phase !== 'turn' || pid !== this.activeId || this.slotLocked || this.busy) return
    const a = this.active
    if (!a) return
    this.slot = Math.max(0, Math.min(a.cards.length, Math.floor(slot)))
    this.changed()
  }

  /** lock in the placement. `force` is used when the timer runs out. */
  lock(pid: string, force = false) {
    if (this.versus || this.phase !== 'turn' || pid !== this.activeId || this.slotLocked) return
    if (this.paused || !this.photoReady) return
    const picked = this.usesCardMap ? this.pin != null : this.slot != null
    if (!picked && !force) return
    this.slotLocked = true
    this.clearTimer()
    if (!picked || !this.challengers().length || this.settings.challengeSeconds <= 0) return this.resolve()
    this.phase = 'challenge'
    this.armTimer(this.settings.challengeSeconds * 1000, () => this.resolve())
    this.changed()
  }

  private validPos(pos: LatLon) {
    return isFinite(pos.lat) && isFinite(pos.lon) && Math.abs(pos.lat) <= 90 && Math.abs(pos.lon) <= 180
  }

  /**
   * A player pins where they think the photo was taken. One pin per photo, final.
   * Map mode: the active player's pin locks the turn, others' pins are challenges.
   * Versus mode: everybody pins at once.
   */
  mapGuess(pid: string, pos: LatLon) {
    if (this.settings.gameMode === 'timeline' || !this.current?.gps || !this.validPos(pos) || this.paused || !this.photoReady) return
    const p = this.player(pid)
    if (!p || p.role !== 'player' || p.pending) return
    pos = { lat: pos.lat, lon: pos.lon }
    if (this.versus) {
      if ((this.phase !== 'turn' && this.phase !== 'challenge') || this.mapGuesses.has(pid)) return
      this.mapGuesses.set(pid, pos)
      if (this.seated.every((x) => !x.connected || this.mapGuesses.has(x.id))) this.resolve()
      else this.changed()
      return
    }
    if (this.phase === 'turn' && pid === this.activeId && !this.slotLocked) {
      this.pin = pos
      this.lock(pid)
    } else if (this.phase === 'challenge' && pid !== this.activeId) {
      if (this.challenges.some((c) => c.id === pid) || p.tokens <= 0) return
      p.tokens--
      this.mapGuesses.set(pid, pos)
      this.challenges.push({ id: pid, slot: -1 })
      this.maybeFinish()
      this.changed()
    }
  }

  /** Resolve the challenge window early once every challenger has answered. */
  private maybeFinish() {
    if (this.phase === 'challenge' && !this.challengers().some((c) => !this.challenges.some((x) => x.id === c.id))) this.resolve()
  }

  private challengers(): EnginePlayer[] {
    return this.seated.filter((p) => p.id !== this.activeId && p.connected && p.tokens > 0)
  }

  challenge(pid: string, slot: number) {
    if (!this.usesTimeline || this.phase !== 'challenge' || this.paused) return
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
    if (!this.usesTimeline || this.phase !== 'turn' || pid === this.activeId || this.busy) return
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
    const gps = photo.gps ?? null
    const outcome = this.rules.resolve({
      activeCards: a.cards,
      activeId: a.id,
      photo,
      slot: this.slot,
      pin: this.pin,
      challenges: this.challenges,
      guesses: this.mapGuesses,
    })
    const { correct, awardedTo: awarded, stolen, map, challengerResults: results } = outcome
    const cardsTo = awarded ? [awarded] : []
    for (const id of cardsTo) {
      const w = this.player(id)
      if (!w) continue
      w.cards = sortCards([...w.cards, { id: photo.id, date: photo.date, hasTime: photo.hasTime, gps }])
      this.history.set(photo.id, photo)
      if (w.cards.length >= this.settings.cardsToWin) this.pendingEnd = true
    }
    this.reveal = {
      photoId: photo.id,
      date: photo.date,
      hasTime: photo.hasTime,
      correct,
      awardedTo: awarded,
      stolen,
      faces: photo.people,
      ownerId: photo.ownerId,
      slot: outcome.slot,
      cardsTo,
      map,
      challengerResults: results,
    }
    this.phase = 'reveal'
    this.changed()
  }

  /** Host: skip the current timer / move on. */
  advance() {
    if (this.paused) return
    if (this.phase === 'turn') {
      if (!this.photoReady) return
      if (this.versus) this.resolve()
      else this.lock(this.activeId ?? '', true)
    } else if (this.phase === 'challenge') this.resolve()
    else if (this.phase === 'reveal') this.nextTurn()
    else if (this.phase === 'lightning') this.resolveLightning()
    else if (this.phase === 'lightning-reveal') this.afterLightning()
  }

  /** Host: skip a turn of an absent player (photo goes back to the deck). */
  skipTurn() {
    if (this.phase !== 'turn' && this.phase !== 'challenge') return
    for (const p of this.players) p.tokens += this.spent(p.id)
    this.loadToken++
    if (this.current) this.deck.push(this.current)
    this.current = null
    this.nextTurn()
  }

  endNow() {
    this.loadToken++
    this.paused = false
    this.held = null
    this.pendingEnd = true
    this.clearTimer()
    this.finishOrLightning(true)
  }

  /** tokens this player has put into the turn that is still open */
  private spent(id: string): number {
    const open = this.phase === 'turn' || this.phase === 'challenge'
    return open && this.challenges.some((c) => c.id === id) ? 1 : 0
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
    if (leaders.length > 1 && !force && this.datedDeck().length) return this.startLightning(leaders.map((l) => l.id))
    this.finish(leaders.map((l) => l.id))
  }

  private finish(winners: string[]) {
    this.clearTimer()
    this.winnerIds = winners
    this.phase = 'finished'
    this.current = null
    this.changed()
  }

  /** Host: back to the lobby with the same players, ready for another round. */
  reset() {
    if (this.phase !== 'finished') return
    this.clearTimer()
    for (const p of this.players) {
      p.cards = []
      p.tokens = this.settings.tokens
    }
    this.deck = []
    this.current = null
    this.history.clear()
    this.shown.clear()
    this.winnerIds = []
    this.reveal = null
    this.notice = null
    this.activeId = null
    this.locked = false
    this.phase = 'lobby'
    this.changed()
  }

  /** the lightning round asks for the year, so it needs a dated photo */
  private datedDeck(): Photo[] {
    return this.deck.filter((p) => p.date != null)
  }

  private pickDated(): Photo | null {
    const pool = this.datedDeck()
    return pool.length ? this.takeFromDeck(pool[Math.floor(this.rng() * pool.length)]) : null
  }

  private startLightning(ids: string[]) {
    this.lightningContenders = ids
    this.lightningGuesses.clear()
    this.lightningReveal = null
    this.phase = 'lightning'
    this.present(this.pickDated()!)
  }

  guess(pid: string, year: number) {
    if (this.phase !== 'lightning' || this.paused || !this.photoReady || !this.lightningContenders.includes(pid)) return
    this.lightningGuesses.set(pid, Math.round(year))
    if (this.lightningContenders.every((c) => this.lightningGuesses.has(c))) return this.resolveLightning()
    this.changed()
  }

  private resolveLightning() {
    const photo = this.current
    if (!photo || this.phase !== 'lightning' || !this.photoReady) return
    this.clearTimer()
    const date = photo.date!
    const year = new Date(date).getFullYear()
    const guesses = this.lightningContenders.map((id) => {
      const g = this.lightningGuesses.get(id)
      return { id, year: g ?? 0, diff: g === undefined ? Infinity : Math.abs(g - year) }
    })
    const best = Math.min(...guesses.map((g) => g.diff))
    const winners = best === Infinity ? this.lightningContenders : guesses.filter((g) => g.diff === best).map((g) => g.id)
    this.lightningReveal = { date, guesses, winners }
    this.phase = 'lightning-reveal'
    this.changed()
  }

  private afterLightning() {
    const winners = this.lightningReveal?.winners ?? []
    if (winners.length === 1 || !this.datedDeck().length) return this.finish(winners)
    this.startLightning(winners)
  }

  // ---- timers --------------------------------------------------------------
  /** Start a timer, or hold it if the game is paused (it starts on resume). */
  private armTimer(ms: number, fn: () => void) {
    if (this.paused) {
      this.clearTimer()
      this.held = { ms, fn }
      return
    }
    this.startTimer(ms, fn)
  }

  private startTimer(ms: number, fn: () => void) {
    this.clearTimer()
    this.timerEnd = this.now() + ms
    this.timerFn = fn
    this.timer = setTimeout(fn, ms)
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.timerEnd = null
    this.timerFn = null
  }

  private timerMs(): number | null {
    if (this.held) return this.held.ms
    return this.timerEnd == null ? null : Math.max(0, this.timerEnd - this.now())
  }

  pause() {
    if (this.paused || this.phase === 'lobby' || this.phase === 'finished') return
    if (this.timerEnd != null && this.timerFn) this.held = { ms: Math.max(0, this.timerEnd - this.now()), fn: this.timerFn }
    this.clearTimer()
    this.paused = true
    this.changed()
  }

  resume() {
    if (!this.paused) return
    this.paused = false
    const h = this.held
    this.held = null
    if (h) this.startTimer(h.ms, h.fn)
    this.changed()
  }

  destroy() {
    this.clearTimer()
  }

  // ---- crash recovery ----------------------------------------------------------
  /** Plain data for IndexedDB. Photos are stored by id only; the host rebuilds them from its saved metadata. */
  serialize(): SavedEngine {
    const inTurn = this.phase === 'turn' || this.phase === 'challenge'
    const deck = [...this.deck.map((p) => p.id), ...(inTurn && this.current ? [this.current.id] : [])]
    return {
      settings: { ...this.settings },
      locked: this.locked,
      phase: this.phase === 'lobby' ? 'lobby' : this.phase === 'finished' ? 'finished' : 'game',
      turnN: this.turnN,
      activeId: this.activeId,
      winnerIds: this.winnerIds,
      deck,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        role: p.role,
        token: p.token,
        avatar: p.avatar,
        pending: p.pending,
        ready: p.ready,
        tokens: p.tokens + this.spent(p.id),
        photosReady: p.photosReady,
        cards: p.cards,
        embeddings: p.embeddings.map((e) => e.buffer.slice(e.byteOffset, e.byteOffset + e.byteLength) as ArrayBuffer),
      })),
    }
  }

  /**
   * Rebuild a saved game. Everybody starts offline; a running game waits ("Waiting for players to reconnect")
   * and continues with a fresh turn as soon as the first player is back. `lookup` turns saved photo ids into
   * photos (null when a photo cannot be restored, such as one from a folder that is no longer open).
   */
  restore(saved: SavedEngine, lookup: (id: string) => Photo | null) {
    this.settings = { ...DEFAULT_SETTINGS, ...saved.settings }
    this.locked = saved.locked
    this.turnN = saved.turnN
    this.winnerIds = saved.winnerIds
    this.players = saved.players.map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      token: p.token,
      avatar: p.avatar,
      pending: p.pending,
      ready: p.ready ?? true,
      tokens: p.tokens,
      photosReady: p.photosReady,
      cards: p.cards,
      embeddings: p.embeddings.map((b) => new Float32Array(b)),
      connected: false,
    }))
    this.history.clear()
    for (const p of this.players)
      for (const c of p.cards) {
        const photo = lookup(c.id)
        if (photo) this.history.set(c.id, photo)
      }
    this.deck = saved.deck.flatMap((id) => lookup(id) ?? [])
    this.current = null
    this.photoReady = false
    this.paused = false
    this.reveal = null
    if (saved.phase === 'lobby') {
      this.phase = 'lobby'
      this.activeId = null
    } else if (saved.phase === 'finished') {
      this.phase = 'finished'
      this.activeId = saved.activeId
    } else {
      this.activeId = saved.activeId
      this.phase = 'turn'
      this.waiting = true
      this.notice = 'Game restored. Waiting for players to reconnect…'
      // somebody had already reached the target when the host went down: finish after the next turn
      this.pendingEnd = this.seated.some((p) => p.cards.length >= this.settings.cardsToWin)
    }
    this.changed()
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
      ready: p.ready,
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
      paused: this.paused,
      preparing: this.preparing,
      loading: !!this.current && !this.photoReady && !this.loadError && (this.phase === 'turn' || this.phase === 'lightning'),
      loadError: this.loadError,
      turn:
        inTurn && this.activeId
          ? {
              n: this.turnN,
              activeId: this.activeId,
              slot: this.slot,
              locked: this.slotLocked,
              timerMs: this.photoReady ? this.timerMs() : null,
              challenges: this.challenges,
              guessed: this.versus ? [...this.mapGuesses.keys()] : [],
              pin: this.slotLocked ? this.pin : null,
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
      places: {},
    }
  }
}
