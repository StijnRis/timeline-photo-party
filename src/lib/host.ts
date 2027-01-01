import { writable, get, type Writable } from 'svelte/store'
import { Engine, type Photo } from './engine'
import { HostNet, type Conn } from './net'
import { createIdentity, identityFromPair, type Identity } from './identity'
import { cachedAnalysis, dateOrFile, IMAGE_RE, readMeta, resizeToJpeg, type Analysis } from './analyze'
import { loadHuman, similarity } from './faces'
import { famousPhoto, loadFamous } from './famous'
import { playable } from './modes'
import { placeName } from './place'
import { matchPeople, selectPhotos, spreadSample, type Candidate } from './selection'
import { randomDigits, randomId, randomRoomCode } from './format'
import { isValidClientMsg, publicSnapshot, safeEqual } from './validate'
import { computeStats, type PhotoStats } from './stats'
import { clearSession, deleteMetas, loadMetas, loadThumb, saveMetas, saveSession, saveThumb, type SavedMeta, type SavedSession } from './persist'
import { BUILD, versionLabel } from './version'
import { DEFAULT_SETTINGS, type ClientMsg, type LatLon, type MetaItem, type Settings, type Snapshot, type UploadProgress } from './types'

export interface Reaction {
  key: string
  emoji: string
  name: string
}

export interface IndexState {
  running: boolean
  done: number
  total: number
  startedAt: number
  finished: boolean
}

/** Background analysis of the photos the game is picked from. */
export interface WarmState {
  done: number
  total: number
  /** how many of them were seen in an earlier round, because there are too few new ones */
  repeats: number
}

/** Progress of what the background analysis had not finished when Start was pressed. */
export interface PrepState {
  done: number
  total: number
  startedAt: number
  /** progress per worker: a player id (their phone) or 'library' (this screen, for the folder) */
  workers: Record<string, { done: number; total: number }>
}

/** What a phone reported about its quick scan, plus what the host measured on its side. */
export interface HostUpload extends UploadProgress {
  /** photos the host received from this phone */
  received: number
  /** average time the host needs to process one batch of photos, in ms */
  hostMs: number
  /** when the last report came in (Date.now) */
  at: number
}

export interface HostUi {
  net: 'connecting' | 'ready' | 'error'
  netDetail: string
  snap: Snapshot
  at: number
  avatars: Record<string, string>
  urls: Record<string, string>
  currentUrl: string | null
  reactions: Reaction[]
  index: IndexState
  warm: WarmState
  prep: PrepState | null
  /** quick-scan progress per phone (player id) */
  uploads: Record<string, HostUpload>
  /** a random folder photo shown while preparing (never one of the photos picked for the game) */
  slide: string | null
  playerPhotos: number
  error: string | null
  /** a phone with a different build tried to join (its build), shown as a popup until dismissed */
  versionClash: number | null
  starting: boolean
  facesReady: boolean | null
  stats: PhotoStats
  log: LogEntry[]
  /** host key fingerprint, part of the join link; null until generated */
  fp: string | null
}

export interface LogEntry {
  at: number
  level: 'info' | 'warn' | 'error'
  msg: string
}

type MetaPhoto = SavedMeta

/** A folder photo: date and place come from a cheap header read, `a` only once it was analysed in full. */
interface LibItem {
  file: File
  exifDate: number | null
  gps: LatLon | null
  a?: Analysis
}

/** a photo the game could use: a folder photo (`lib`) or a phone photo (`meta`) */
interface Job {
  id: string
  lib?: LibItem
  meta?: MetaPhoto
  date: number | null
  gps: LatLon | null
}

/** a phone photo whose details (hash, preview, faces) arrived; before that only date and place are known */
const detailed = (m: SavedMeta) => m.thumb.size > 0

const dateOf = (it: LibItem, allowFileDates: boolean): number | null => dateOrFile(it.exifDate, it.file, allowFileDates)

const MAX_PLAYERS = 12
const MAX_AUDIENCE = 60
/** memory safety net on the presenter: photos beyond this are refused and the phone is told */
const MAX_PHOTOS_PER_PLAYER = 20000
const FETCH_TIMEOUT_MS = 25000
/** folder photos that get analysed in full, as a multiple of the deck size (filters drop some of them) */
const SUBSET_FACTOR = 3
const SCAN_WORKERS = 6
const ANALYSE_WORKERS = 3
/** photos a phone is asked to analyse at a time */
const PHONE_BATCH = 12
/** photos analysed before looking again at which ones are wanted (more may have arrived) */
const WARM_STEP = 48
const SLIDE_MS = 2500

/** The data channel may hand binary data over as ArrayBuffer or as a typed-array view; normalise. */
export function toBuffer(x: unknown): ArrayBuffer | null {
  if (x instanceof ArrayBuffer) return x
  if (ArrayBuffer.isView(x)) return x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength) as ArrayBuffer
  return null
}

export class HostGame {
  engine: Engine
  net: HostNet
  ui: Writable<HostUi>
  private connByPlayer = new Map<string, Conn>()
  private playerByConn = new Map<string, string>()
  private metas: MetaPhoto[] = []
  private fetches = new Map<string, Promise<Blob>>()
  private waiters = new Map<
    string,
    { resolve: (b: Blob) => void; reject: (e: Error) => void; ownerId: string; clientId: string; timer: ReturnType<typeof setTimeout> }
  >()
  private badPasswords: number[] = []
  private stale = new Set<string>()
  private uploads = new Map<string, HostUpload>()
  private batchMs = new Map<string, { ms: number; n: number }>()
  private liveness: ReturnType<typeof setInterval> | null = null
  private statsTimer: ReturnType<typeof setTimeout> | null = null
  private library: LibItem[] = []
  private abortIndex = false
  /** set by Start: the background analysis stops and Start finishes what is missing */
  private stopWarm = false
  private warmRun: Promise<void> | null = null
  /** photos that could not be analysed: not asked for again */
  private failed = new Set<string>()
  private warmList: Job[] = []
  private warmCancel: (() => void) | null = null
  private places: Record<string, string> = {}
  /** photos seen in earlier rounds of this lobby: a new round shows others */
  private played = new Set<string>()
  private scan: Promise<void> = Promise.resolve()
  private prepStop: (() => void) | null = null
  /** phone photos waiting for their analysis, by meta id */
  private pendingScan = new Map<string, MetaPhoto>()
  private facesDone = new Set<string>()
  private onScanned: ((ownerId: string, done: boolean) => void) | null = null
  private slideTimer: ReturnType<typeof setInterval> | null = null
  private raf: ReturnType<typeof setTimeout> | null = null
  private wake: { release(): Promise<void> } | null = null
  private identity: Identity | null = null
  /** true when the room was restored from a saved session: its old signalling registration may linger a while */
  resumed = false
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private savedThumbs = new Set<string>()

  constructor(
    public code = randomRoomCode(),
    net: HostNet = new HostNet(),
  ) {
    this.net = net
    this.engine = new Engine(code)
    this.engine.settings = { ...DEFAULT_SETTINGS, password: randomDigits(4) }
    this.ui = writable<HostUi>({
      net: 'connecting',
      netDetail: '',
      snap: this.engine.snapshot(),
      at: performance.now(),
      avatars: {},
      versionClash: null,
      urls: {},
      currentUrl: null,
      reactions: [],
      index: { running: false, done: 0, total: 0, startedAt: 0, finished: false },
      warm: { done: 0, total: 0, repeats: 0 },
      prep: null,
      uploads: {},
      slide: null,
      playerPhotos: 0,
      error: null,
      starting: false,
      facesReady: null,
      stats: computeStats([]),
      log: [],
      fp: null,
    })
    this.engine.onChange = () => this.scheduleSync()
  }

  /**
   * Rebuild a game from IndexedDB: same room code and host key (so phones recognise us), the
   * photo metadata of every phone, and the game state. Phones rejoin on their own with their saved token.
   */
  static async fromSaved(saved: SavedSession, net?: HostNet): Promise<HostGame> {
    const game = new HostGame(saved.code, net)
    game.resumed = true
    game.identity = await identityFromPair(saved.identity)
    game.metas = await loadMetas(saved.metaIds)
    const byId = new Map(game.metas.map((m) => [m.id, m]))
    // who is in which photo is not stored: match again against the saved selfies
    const roster = saved.engine.players
      .filter((p) => p.role === 'player' && p.embeddings.length)
      .map((p) => ({ id: p.id, embeddings: p.embeddings.map((b) => new Float32Array(b)) }))
    const human = roster.length ? await game.ensureFaces() : null
    const people = (faces: Float32Array[]) => (human ? matchPeople(faces, roster, similarity, saved.engine.settings.faceThreshold) : [])
    const thumbs = new Map<string, Blob>()
    const wanted = [...saved.engine.deck, ...saved.engine.players.flatMap((p) => p.cards.map((c) => c.id))]
    for (const id of wanted)
      if (id.startsWith('lib-')) {
        const t = await loadThumb(id)
        if (t) thumbs.set(id, t)
      }
    const cardMeta = new Map(saved.engine.players.flatMap((p) => p.cards.map((c) => [c.id, c] as const)))
    let lost = 0
    game.engine.restore(saved.engine, (id) => {
      const m = byId.get(id)
      if (m) return game.photoFromMeta(m, people(m.faces))
      const t = thumbs.get(id)
      const c = cardMeta.get(id)
      if (t && c) {
        game.savedThumbs.add(id)
        return {
          id,
          date: c.date,
          hasTime: c.hasTime,
          gps: c.gps ?? null,
          ownerId: null,
          faces: [],
          people: [],
          load: () => Promise.resolve(t),
          thumb: () => Promise.resolve(t),
        }
      }
      if (saved.engine.deck.includes(id)) lost++
      return null
    })
    for (const m of game.metas) {
      const owner = game.engine.player(m.ownerId)
      if (owner) owner.photosReady = game.metas.filter((x) => x.ownerId === m.ownerId).length
    }
    if (lost) game.log('warn', `${lost} photo${lost === 1 ? '' : 's'} from the folder could not be restored. Load the folder again to add them back`)
    game.log('info', `Game restored: ${game.engine.players.length} people, ${game.metas.length} photos. Phones will rejoin by themselves`)
    game.sync()
    return game
  }

  /** Connect the network callbacks to the game. `open()` does this; tests call it on a fake network. */
  wire() {
    this.net.onStatus = (net, d) => {
      this.patch({ net, netDetail: d ?? '' })
      if (net === 'error' && this.resumed && d === 'unavailable-id') return // retried below
      if (net === 'error') this.log('error', `Signalling server problem: ${d}`)
      else if (net === 'connecting' && get(this.ui).net === 'ready')
        this.log('warn', 'Lost the signalling server, reconnecting (existing players stay connected)')
    }
    this.net.onMessage = (c, m) => this.onMessage(c, m)
    this.net.onClose = (c) => {
      const pid = this.playerByConn.get(c.id)
      this.playerByConn.delete(c.id)
      if (pid && this.connByPlayer.get(pid)?.id === c.id) {
        this.connByPlayer.delete(pid)
        this.engine.setConnected(pid, false)
        this.release(pid)
        this.log('warn', `${this.engine.player(pid)?.name ?? 'A player'} disconnected`)
      }
    }
  }

  /** The host key phones check against the fingerprint in the join link (kept across a resume). */
  async prepareIdentity() {
    this.identity ??= await createIdentity()
    this.net.identity = this.identity
    this.patch({ fp: this.identity.fp })
  }

  async open() {
    this.wire()
    await this.prepareIdentity()
    // after a reload the signalling server may still hold the old registration of this room for a minute
    for (let attempt = 0; ; attempt++) {
      try {
        await this.net.open(this.code)
        break
      } catch (e) {
        if (!this.resumed || (e as { type?: string })?.type !== 'unavailable-id' || attempt >= 25) throw e
        this.patch({ netDetail: 'Reclaiming the room…' })
        await new Promise((r) => setTimeout(r, 3000))
      }
    }
    this.liveness = setInterval(() => this.checkLiveness(), 3000)
    this.requestWakeLock()
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && this.requestWakeLock())
  }

  private async requestWakeLock() {
    try {
      this.wake = await (navigator as any).wakeLock?.request('screen')
    } catch {
      /* not supported or denied */
    }
  }

  destroy() {
    this.abortIndex = true
    if (this.liveness) clearInterval(this.liveness)
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.engine.destroy()
    this.net.destroy()
    this.wake?.release().catch(() => {})
  }

  private patch(p: Partial<HostUi>) {
    this.ui.update((u) => ({ ...u, ...p }))
  }

  // ---- sync to UI and phones -------------------------------------------------
  private scheduleSync() {
    if (this.raf) return
    this.raf = setTimeout(() => {
      this.raf = null
      this.sync()
    }, 30)
  }

  private sync() {
    this.lookUpPlaces()
    const snap = this.snapshot()
    const avatars: Record<string, string> = {}
    for (const p of this.engine.players) if (p.avatar) avatars[p.id] = p.avatar
    this.patch({ snap, at: performance.now(), avatars, playerPhotos: this.metas.length, uploads: this.uploadsUi() })
    // only to peers that joined (passed hello and any password); never include the password
    this.net.broadcast({ t: 'snap', snap: publicSnapshot(snap) }, (c) => this.playerByConn.has(c.id))
    this.syncUrls()
    this.saveSoon()
  }

  private snapshot(): Snapshot {
    return { ...this.engine.snapshot(), places: { ...this.places } }
  }

  /** Names for the towns of the cards and the revealed photo. A photo still being guessed is never named. */
  private lookUpPlaces() {
    const e = this.engine
    const cur = e.current
    const open = e.players.flatMap((p) => p.cards)
    if (cur?.gps) {
      if (e.phase === 'reveal') open.push({ ...cur })
      else void placeName(cur.gps) // ask early, so it is there at the reveal
    }
    for (const { id, gps } of open) {
      if (!gps) continue
      void placeName(gps).then((name) => {
        if (this.places[id] === name) return
        this.places[id] = name
        this.scheduleSync()
      })
    }
  }

  private shownId: string | null = null
  private thumbCache = new Map<string, Promise<string>>()
  private fullCache = new Map<string, Promise<string>>()

  private syncUrls() {
    const need = new Set<string>()
    for (const p of this.engine.players) for (const c of p.cards) need.add(c.id)
    for (const id of need) this.thumbFor(id)
    const cur = this.engine.current
    const showing = ['turn', 'challenge', 'reveal', 'lightning', 'lightning-reveal'].includes(this.engine.phase)
    // only show the picture once the engine says it has arrived (so the clock and the picture agree)
    const want = showing && cur && (this.engine.photoReady || this.engine.phase === 'reveal') ? cur.id : null
    if (want === this.shownId) return
    this.shownId = want
    this.patch({ currentUrl: null })
    if (want && cur) {
      let p = this.fullCache.get(want)
      if (!p) {
        p = cur.load().then((b) => URL.createObjectURL(b))
        this.fullCache.set(want, p)
        p.catch(() => this.fullCache.delete(want))
      }
      p.then((u) => this.shownId === want && this.patch({ currentUrl: u })).catch(() => {})
    }
  }

  private thumbFor(id: string) {
    const photo = this.engine.history.get(id)
    if (!photo || this.thumbCache.has(id)) return
    const p = (photo.thumb ? photo.thumb() : photo.load()).then((b) => URL.createObjectURL(b))
    this.thumbCache.set(id, p)
    p.then((u) => this.ui.update((s) => ({ ...s, urls: { ...s.urls, [id]: u } }))).catch(() => this.thumbCache.delete(id))
  }

  // ---- crash recovery ----------------------------------------------------------
  private saveSoon() {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.save()
    }, 1500)
  }

  private async save() {
    const e = this.engine
    if (!this.identity) return
    if (e.phase === 'finished') return clearSession()
    if (e.phase === 'lobby' && !e.players.length) return
    // folder photos on a timeline cannot be reopened after a reload: keep their previews
    for (const p of e.players)
      for (const c of p.cards)
        if (c.id.startsWith('lib-') && !this.savedThumbs.has(c.id)) {
          this.savedThumbs.add(c.id)
          const photo = e.history.get(c.id)
          void photo?.thumb?.().then(
            (b) => saveThumb(c.id, b),
            () => this.savedThumbs.delete(c.id),
          )
        }
    await saveSession({ v: 1, at: Date.now(), code: this.code, identity: this.identity.pair, engine: e.serialize(), metaIds: this.metas.map((m) => m.id) })
  }

  /** Forget the saved game (the host chose to start fresh). */
  static discardSaved() {
    return clearSession()
  }

  // ---- settings & moderation ---------------------------------------------------
  setSettings(patch: Partial<Settings>) {
    Object.assign(this.engine.settings, patch)
    if (patch.tokens !== undefined && this.engine.phase === 'lobby') for (const p of this.engine.players) p.tokens = patch.tokens
    this.sync()
    this.statsSoon()
    void this.warm()
  }

  dismissVersionClash() {
    this.patch({ versionClash: null })
  }

  approve(id: string, ok: boolean) {
    const p = this.engine.player(id)
    if (!p) return
    const conn = this.connByPlayer.get(id)
    if (!ok) {
      conn?.send({ t: 'denied', reason: 'The host declined your request.' })
      conn?.close()
      this.engine.removePlayer(id)
      return
    }
    p.pending = false
    conn?.send({ t: 'welcome', playerId: p.id, token: p.token, role: p.role, have: this.havePhotos(p.id), started: this.engine.locked })
    this.engine.setConnected(id, true)
    this.sync()
  }

  kick(id: string) {
    const conn = this.connByPlayer.get(id)
    conn?.send({ t: 'kicked' })
    setTimeout(() => conn?.close(), 200)
    this.engine.removePlayer(id)
    this.uploads.delete(id)
    this.batchMs.delete(id)
    const dropped = this.metas.filter((m) => m.ownerId === id).map((m) => m.id)
    this.metas = this.metas.filter((m) => m.ownerId !== id)
    void deleteMetas(dropped)
    this.statsSoon()
    this.sync()
  }

  // ---- incoming messages -----------------------------------------------------------
  private havePhotos(pid: string): string[] {
    return this.metas.filter((m) => m.ownerId === pid).map((m) => m.clientId)
  }

  /**
   * A phone that went to sleep or into the background often keeps its connection "open" for a long time
   * without being able to answer. Treat 20 s of silence as offline (the pings come every 8 s) and say so.
   */
  private checkLiveness() {
    const now = Date.now()
    for (const [pid, conn] of this.connByPlayer) {
      if (now - conn.lastSeen > 20000 && !this.stale.has(pid)) {
        this.stale.add(pid)
        this.engine.setConnected(pid, false)
        this.release(pid)
        this.log('warn', `${this.engine.player(pid)?.name ?? 'A player'} stopped responding (screen locked or app in the background?)`)
      }
    }
  }

  private onMessage(conn: Conn, msg: ClientMsg) {
    if (!isValidClientMsg(msg)) return
    const pid0 = this.playerByConn.get(conn.id)
    if (pid0 && this.stale.delete(pid0)) {
      this.engine.setConnected(pid0, true)
      this.log('info', `${this.engine.player(pid0)?.name ?? 'A player'} is responding again`)
    }
    if (msg.t === 'ping') return conn.send({ t: 'pong' })
    if (msg.t === 'hello') return this.onHello(conn, msg)
    const pid = this.playerByConn.get(conn.id)
    const player = pid ? this.engine.player(pid) : undefined
    if (!pid || !player || player.pending) return
    const e = this.engine
    switch (msg.t) {
      case 'faces':
        player.embeddings = msg.embeddings.slice(0, 6).flatMap((b) => {
          const x = toBuffer(b)
          return x ? [new Float32Array(x)] : []
        })
        this.log('info', `${player.name}: ${player.embeddings.length} face scan(s) received`)
        void this.ensureFaces().then(() => {
          this.statsSoon()
          void this.warm()
        })
        break
      case 'role': {
        const s = e.settings
        if (e.locked || e.phase !== 'lobby' || (msg.role !== 'player' && msg.role !== 'audience')) break
        if (msg.role === 'audience' && !s.allowAudience) break
        if (msg.role !== player.role && e.players.filter((p) => p.role === msg.role).length >= (msg.role === 'player' ? MAX_PLAYERS : MAX_AUDIENCE)) break
        player.role = msg.role
        player.ready = msg.role === 'audience'
        this.log('info', `${player.name} is now a ${msg.role === 'audience' ? 'spectator' : 'player'}`)
        conn.send({ t: 'welcome', playerId: player.id, token: player.token, role: player.role, have: this.havePhotos(player.id), started: e.locked })
        this.sync()
        break
      }
      case 'profile':
        if (typeof msg.avatar === 'string' && msg.avatar.startsWith('data:image/') && msg.avatar.length < 30000) player.avatar = msg.avatar
        player.ready = true
        this.log('info', `${player.name} is ready`)
        this.sync()
        break
      case 'meta': {
        const t0 = performance.now()
        this.onMeta(player.id, msg.items)
        const b = this.batchMs.get(player.id) ?? { ms: 0, n: 0 }
        this.batchMs.set(player.id, { ms: b.ms + performance.now() - t0, n: b.n + 1 })
        break
      }
      case 'progress':
        this.onProgress(player.id, msg.p)
        break
      case 'photo-data':
        this.onPhotoData(player.id, msg.id, msg.data)
        break
      case 'photo-missing':
        this.failed.add(`${player.id}-${msg.id}`)
        this.scanned(`${player.id}-${msg.id}`)
        this.failWaiter(player.id, msg.id, new Error(`${player.name}'s phone no longer has that photo (page reloaded?)`))
        break
      case 'place':
        e.place(pid, msg.slot)
        break
      case 'mapguess':
        e.mapGuess(pid, { lat: msg.lat, lon: msg.lon })
        break
      case 'lock':
        e.lock(pid)
        break
      case 'challenge':
        e.challenge(pid, msg.slot)
        break
      case 'vote':
        e.vote(pid, msg.slot)
        break
      case 'guess':
        e.guess(pid, msg.year)
        break
      case 'react':
        this.react(player.name, String(msg.emoji).slice(0, 4))
        break
    }
  }

  private react(name: string, emoji: string) {
    const r: Reaction = { key: randomId(6), emoji, name }
    this.ui.update((u) => ({ ...u, reactions: [...u.reactions.slice(-30), r] }))
    setTimeout(() => this.ui.update((u) => ({ ...u, reactions: u.reactions.filter((x) => x.key !== r.key) })), 4000)
  }

  private onHello(conn: Conn, msg: Extract<ClientMsg, { t: 'hello' }>) {
    this.net.markHello(conn)
    if (msg.build !== BUILD) {
      conn.send({ t: 'version', build: BUILD })
      setTimeout(() => conn.close(), 300)
      this.patch({ versionClash: msg.build ?? 0 })
      this.log('warn', `${msg.name || 'A phone'} runs a different version (${msg.build ? versionLabel(msg.build) : 'older'}), refresh it`)
      return
    }
    const e = this.engine
    const existing = msg.token ? e.playerByToken(msg.token) : undefined
    if (existing) {
      // reconnect: rebind connection
      const old = this.connByPlayer.get(existing.id)
      if (old && old.id !== conn.id) {
        this.playerByConn.delete(old.id)
        old.close()
      }
      this.connByPlayer.set(existing.id, conn)
      this.playerByConn.set(conn.id, existing.id)
      this.stale.delete(existing.id)
      e.setConnected(existing.id, true)
      this.log('info', `${existing.name} reconnected`)
      for (const w of this.waiters.values()) if (w.ownerId === existing.id) conn.send({ t: 'want', id: w.clientId })
      this.requestScan(this.scanFaces, existing.id)
      if (existing.pending) conn.send({ t: 'pending' })
      else conn.send({ t: 'welcome', playerId: existing.id, token: existing.token, role: existing.role, have: this.havePhotos(existing.id), started: e.locked })
      conn.send({ t: 'snap', snap: publicSnapshot(this.snapshot()) })
      void this.warm()
      return
    }
    // one player per connection; a second hello without a valid token is ignored
    if (this.playerByConn.has(conn.id)) return
    const s = e.settings
    if (s.password) {
      const now = Date.now()
      this.badPasswords = this.badPasswords.filter((t) => now - t < 60_000)
      const who = `"${(msg.name || 'Guest').trim().slice(0, 20)}"`
      if (this.badPasswords.length >= 5) {
        this.log('warn', `${who} was blocked: too many wrong passwords in the last minute`)
        return this.deny(conn, 'Too many wrong passwords. Try again in a minute.')
      }
      if (!safeEqual(msg.password, s.password)) {
        this.badPasswords.push(now)
        this.log('warn', `${who} tried a wrong room password`)
        return this.deny(conn, 'Wrong password.')
      }
    }
    let role = msg.role
    if (role === 'audience' && !s.allowAudience) return this.deny(conn, 'This room does not allow spectators.')
    if (role === 'player' && e.locked) role = s.allowAudience ? 'audience' : role
    if (role === 'player' && e.locked) return this.deny(conn, 'The game has already started.')
    const count = e.players.filter((p) => p.role === role).length
    if (count >= (role === 'player' ? MAX_PLAYERS : MAX_AUDIENCE)) return this.deny(conn, 'The room is full.')
    let name = (msg.name || 'Guest').trim().slice(0, 20)
    const taken = new Set(e.players.map((p) => p.name.toLowerCase()))
    if (taken.has(name.toLowerCase())) {
      let i = 2
      while (taken.has(`${name} ${i}`.toLowerCase())) i++
      name = `${name} ${i}`
    }
    const p = e.addPlayer({ id: randomId(6), name, role, token: randomId(16), avatar: null, pending: s.requireApproval })
    this.connByPlayer.set(p.id, conn)
    this.playerByConn.set(conn.id, p.id)
    this.log('info', `${p.name} ${p.pending ? 'asks to join' : 'joined'} as ${p.role}`)
    if (p.pending) conn.send({ t: 'pending' })
    else conn.send({ t: 'welcome', playerId: p.id, token: p.token, role: p.role, have: [], started: e.locked })
    this.sync()
  }

  private deny(conn: Conn, reason: string) {
    conn.send({ t: 'denied', reason })
    setTimeout(() => conn.close(), 300)
  }

  private onProgress(pid: string, p: UploadProgress) {
    this.uploads.set(pid, { ...p, received: 0, hostMs: 0, at: Date.now() })
    this.scheduleSync()
  }

  /** the phones' reports with what the host itself counted and measured, always fresh */
  private uploadsUi(): Record<string, HostUpload> {
    const out: Record<string, HostUpload> = {}
    for (const [id, u] of this.uploads) {
      const b = this.batchMs.get(id)
      out[id] = { ...u, received: this.engine.player(id)?.photosReady ?? 0, hostMs: b ? b.ms / b.n : 0 }
    }
    return out
  }

  private onMeta(ownerId: string, items: MetaItem[]) {
    const owner = this.engine.player(ownerId)
    if (!owner || this.engine.locked || !Array.isArray(items)) return
    const mine = new Map(this.metas.filter((m) => m.ownerId === ownerId).map((m) => [m.clientId, m]))
    const have = new Set(mine.keys())
    const acked: string[] = []
    const refused: string[] = []
    const added: MetaPhoto[] = []
    for (const it of items.slice(0, 200)) {
      if (!it || typeof it.id !== 'string' || (it.date !== null && !isFinite(it.date))) continue
      acked.push(it.id)
      const known = mine.get(it.id)
      if (known) {
        // a date typed in on the phone afterwards
        if (known.date == null && it.date != null) {
          known.date = it.date
          added.push(known)
        }
        if (!it.thumb) this.failed.delete(known.id) // picked again on the phone
        // details of a photo the host picked
        if (it.thumb && (!detailed(known) || this.pendingScan.has(known.id))) {
          if (this.fillDetails(known, it)) {
            if (this.scanFaces && this.pendingScan.has(known.id)) this.facesDone.add(known.id)
            added.push(known)
          } else this.failed.add(known.id)
          this.scanned(known.id)
        }
        continue
      }
      if (have.size >= MAX_PHOTOS_PER_PLAYER) {
        refused.push(it.id)
        continue
      }
      have.add(it.id)
      const meta: MetaPhoto = {
        id: `${ownerId}-${it.id}`,
        ownerId,
        clientId: it.id,
        date: it.date,
        hasTime: it.hasTime && it.dateSource === 'exif',
        gps: it.gps ?? null,
        hash: '',
        sharp: 0,
        w: 0,
        h: 0,
        faces: [],
        thumb: new Blob([]),
      }
      if (it.thumb) this.fillDetails(meta, it)
      this.metas.push(meta)
      mine.set(it.id, meta)
      added.push(meta)
    }
    if (added.length) void saveMetas(added)
    owner.photosReady = have.size
    this.connByPlayer.get(ownerId)?.send({ t: 'meta-ack', ids: acked, ...(refused.length ? { refused, limit: MAX_PHOTOS_PER_PLAYER } : {}) })
    this.statsSoon()
    this.scheduleSync()
    void this.warm()
  }

  private fillDetails(m: MetaPhoto, it: MetaItem): boolean {
    const thumb = toBuffer(it.thumb)
    if (!thumb || thumb.byteLength > 120_000) return false
    m.hash = String(it.hash ?? '').slice(0, 16)
    m.sharp = Number(it.sharp) || 0
    m.w = Number(it.w) || 0
    m.h = Number(it.h) || 0
    m.faces = (it.faces ?? []).slice(0, 12).flatMap((b) => {
      const x = toBuffer(b)
      return x ? [new Float32Array(x)] : []
    })
    m.thumb = new Blob([thumb], { type: 'image/jpeg' })
    return true
  }

  // ---- fetching full photos from phones, only when the game needs them ---------
  /** Ask the owner's phone for the full image. Resolves with the JPEG, rejects with a readable reason. */
  fetchFromPhone(ownerId: string, clientId: string): Promise<Blob> {
    const key = `${ownerId}/${clientId}`
    const cached = this.fetches.get(key)
    if (cached) return cached
    const name = this.engine.player(ownerId)?.name ?? 'a player'
    const p = new Promise<Blob>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(key)
        reject(new Error(`${name}'s phone did not send the photo in ${FETCH_TIMEOUT_MS / 1000}s`))
      }, FETCH_TIMEOUT_MS)
      this.waiters.set(key, { resolve, reject, ownerId, clientId, timer })
      const conn = this.connByPlayer.get(ownerId)
      if (conn) conn.send({ t: 'want', id: clientId })
      else this.log('warn', `${name} is offline, waiting for them to reconnect to fetch a photo`)
    })
    this.fetches.set(key, p)
    p.catch((e) => {
      this.fetches.delete(key)
      this.log('warn', String(e.message ?? e))
    })
    return p
  }

  private onPhotoData(ownerId: string, clientId: string, data: ArrayBuffer) {
    const key = `${ownerId}/${clientId}`
    const w = this.waiters.get(key)
    if (!w) return
    clearTimeout(w.timer)
    this.waiters.delete(key)
    const buf = toBuffer(data)
    if (!buf || buf.byteLength < 100 || buf.byteLength > 8_000_000)
      return w.reject(new Error(`received an invalid photo (${Object.prototype.toString.call(data)}, ${buf?.byteLength ?? 0} bytes)`))
    w.resolve(new Blob([buf], { type: 'image/jpeg' }))
  }

  private failWaiter(ownerId: string, clientId: string, err: Error) {
    const key = `${ownerId}/${clientId}`
    const w = this.waiters.get(key)
    if (!w) return
    clearTimeout(w.timer)
    this.waiters.delete(key)
    w.reject(err)
  }

  // ---- event log (shown to the host so problems are never silent) --------------
  log(level: LogEntry['level'], msg: string) {
    const entry: LogEntry = { at: Date.now(), level, msg }
    if (level !== 'info') console.warn('[snapster]', msg)
    this.ui.update((u) => ({ ...u, log: [...u.log.slice(-99), entry] }))
  }

  // ---- statistics ---------------------------------------------------------------------
  private statsSoon() {
    if (this.statsTimer) return
    this.statsTimer = setTimeout(() => {
      this.statsTimer = null
      this.patch({ stats: this.buildStats() })
    }, 400)
  }

  private rosterNow() {
    return this.engine.players.filter((p) => p.role === 'player' && !p.pending && p.embeddings.length).map((p) => ({ id: p.id, embeddings: p.embeddings }))
  }

  private buildStats(): PhotoStats {
    const roster = this.rosterNow()
    const thr = this.engine.settings.faceThreshold
    const ready = get(this.ui).facesReady
    const people = (faces: Float32Array[]) => (ready && roster.length ? matchPeople(faces, roster, similarity, thr) : [])
    return computeStats([
      ...this.metas.map((m) => ({ owner: m.ownerId, date: m.date, faces: m.faces.length, hasLocation: !!m.gps, people: people(m.faces) })),
      ...this.library.map((l) => ({
        owner: 'library',
        date: dateOf(l, this.engine.settings.allowFileDates),
        faces: l.a?.faces.length ?? 0,
        hasLocation: !!l.gps,
        people: l.a ? people(l.a.faces) : [],
      })),
    ])
  }

  refreshStats() {
    this.statsSoon()
  }

  // ---- pause ----------------------------------------------------------------------------------
  togglePause() {
    if (this.engine.paused) this.engine.resume()
    else this.engine.pause()
    this.log('info', this.engine.paused ? 'Game paused' : 'Game resumed')
  }

  // ---- USB / folder library ----------------------------------------------------------
  /**
   * Scan the folder: read only date and place from each file header (fast, no decoding).
   * The expensive analysis (decoding, faces) happens after Start, on a spread-out subset.
   */
  indexLibrary(files: File[]) {
    const images = files.filter((f) => IMAGE_RE.test(f.name) || f.type.startsWith('image/'))
    this.abortIndex = false
    this.stopWarm = false
    const ix: IndexState = { running: true, done: 0, total: images.length, startedAt: Date.now(), finished: false }
    const library: LibItem[] = []
    this.library = library
    this.failed.clear() // folder photos are known by their position, which starts over
    this.patch({ index: { ...ix } })
    const queue = images.slice().reverse()
    const worker = async () => {
      for (let file = queue.pop(); file && !this.abortIndex; file = queue.pop()) {
        const m = await readMeta(file)
        const it: LibItem = { file, exifDate: m.date, gps: m.gps }
        library.push(it)
        if (++ix.done % 50 === 0) {
          this.patch({ index: { ...ix } })
          this.statsSoon()
        }
      }
    }
    this.scan = Promise.all(Array.from({ length: SCAN_WORKERS }, worker)).then(() => {
      ix.running = false
      ix.finished = !this.abortIndex
      this.statsSoon()
      this.patch({ index: { ...ix } })
      void this.warm()
    })
    return this.scan
  }

  /**
   * Analyse, while the lobby waits, exactly the photos Start needs, so that pressing Start has nothing
   * left to do. It looks again after every step, so new photos, selfies and settings are picked up.
   */
  private warm(): Promise<void> {
    if (this.stopWarm || this.engine.phase !== 'lobby' || this.engine.settings.famous) return Promise.resolve()
    // starts on a later tick, so `warmRun` is set before anything can finish and clear it
    return (this.warmRun ??= Promise.resolve().then(async () => {
      const stopped = new Promise<void>((resolve) => (this.warmCancel = resolve))
      try {
        while (!this.stopWarm) {
          const faces = this.rosterNow().length > 0 && !!(await this.ensureFaces())
          const todo = this.missing(faces)
          this.warmProgress(faces)
          if (!todo.length) break
          await this.analyse(todo.slice(0, WARM_STEP), faces, stopped, () => this.warmProgress(faces))
        }
      } finally {
        this.warmRun = null
        this.warmCancel = null
        this.statsSoon()
      }
    }))
  }

  private warmProgress(faces: boolean) {
    const done = this.warmList.filter((c) => this.analysed(c, faces)).length
    this.patch({ warm: { total: this.warmList.length, done, repeats: this.warmList.filter((c) => this.played.has(c.id)).length } })
  }

  /**
   * The photos the game is picked from: about SUBSET_FACTOR x deckSize of those the mode can play,
   * spread over time and place, from phones and folder alike. No randomness, so the background
   * analysis and Start agree on them.
   */
  private wanted(): Job[] {
    const e = this.engine
    const pool = this.unplayed(this.candidates().filter((c) => playable(e.rules, c)))
    return spreadSample(pool, e.settings.deckSize * SUBSET_FACTOR, () => 0.5)
  }

  /** The wanted photos that still have to be analysed and can be: phones that are away are not waited for. */
  private missing(faces: boolean): Job[] {
    this.warmList = this.wanted()
    return this.warmList.filter((c) => !this.analysed(c, faces) && !this.failed.has(c.id) && (!c.meta || !!this.engine.player(c.meta.ownerId)?.connected))
  }

  /** Every photo the game could use, from the folder and from the phones alike. */
  private candidates(): Job[] {
    const e = this.engine
    const allow = e.settings.allowFileDates
    return [
      ...this.library.map((it, i) => ({ id: `lib-${i}`, lib: it, date: dateOf(it, allow), gps: it.gps })),
      ...this.metas.filter((m) => e.player(m.ownerId)).map((m) => ({ id: m.id, meta: m, date: m.date, gps: m.gps ?? null })),
    ]
  }

  /** Has this photo been analysed (with `faces`: including its faces)? Same question for folder and phone photos. */
  private analysed(c: Job, faces: boolean): boolean {
    if (c.lib) return faces ? !!c.lib.a?.facesDone : !!c.lib.a
    return detailed(c.meta!) && (!faces || this.facesDone.has(c.meta!.id))
  }

  /**
   * Analyse these photos, in this order: folder photos here a few at a time, phone photos on the
   * phones, in small batches per phone so stopping never waits long. `onStep` fires once per finished
   * photo, with its owner ('library' for the folder). Ends when all are done or `stop` resolves.
   */
  private async analyse(jobs: Job[], faces: boolean, stop: Promise<void>, onStep: (owner: string) => void) {
    let halted = false
    void stop.then(() => (halted = true))
    const allow = this.engine.settings.allowFileDates
    const folder = jobs.flatMap((j) => (j.lib ? [j.lib] : [])).reverse()
    const phones = new Map<string, MetaPhoto[]>()
    for (const j of jobs) if (j.meta) phones.set(j.meta.ownerId, [...(phones.get(j.meta.ownerId) ?? []), j.meta])
    const idle = new Map<string, () => void>()
    this.onScanned = (owner, done) => {
      if (done) onStep(owner)
      if (![...this.pendingScan.values()].some((m) => m.ownerId === owner)) idle.get(owner)?.()
    }
    const local = async () => {
      for (let it = folder.pop(); it && !halted; it = folder.pop()) {
        try {
          it.a = await cachedAnalysis(it.file, { faces, allowFileDate: allow })
        } catch {
          this.failed.add(`lib-${this.library.indexOf(it)}`) // unreadable photo
        }
        onStep('library')
      }
    }
    const remote = async (owner: string, queue: MetaPhoto[]) => {
      while (queue.length && !halted) {
        const batch = queue.splice(0, PHONE_BATCH)
        await Promise.race([
          new Promise<void>((resolve) => {
            idle.set(owner, resolve)
            for (const m of batch) this.pendingScan.set(m.id, m)
            this.requestScan(faces, owner)
          }),
          stop,
        ])
      }
    }
    await Promise.all([...Array.from({ length: ANALYSE_WORKERS }, local), ...[...phones].map(([owner, queue]) => remote(owner, queue))])
    this.pendingScan.clear()
    this.onScanned = null
  }

  cancelIndex() {
    this.abortIndex = true
  }

  async ensureFaces() {
    const h = await loadHuman()
    this.patch({ facesReady: !!h })
    return h
  }

  // ---- finishing the analysis when Start is pressed early -------------------------------------
  /** Analyse what the background had not finished. Starting early (prepStop) uses whatever is ready. */
  private async analyseRest(faces: boolean) {
    const e = this.engine
    const todo = this.missing(faces)
    if (!todo.length) return
    const workers: PrepState['workers'] = {}
    for (const c of todo) (workers[c.meta?.ownerId ?? 'library'] ??= { done: 0, total: 0 }).total++
    const prep: PrepState = { done: 0, total: todo.length, startedAt: Date.now(), workers }
    const stop = new Promise<void>((resolve) => (this.prepStop = resolve))
    e.preparing = true
    this.patch({ prep: { ...prep } })
    this.sync()
    this.startSlides(new Set(this.warmList.flatMap((x) => (x.lib ? [x.lib] : []))))
    // spread-out order: any prefix of `todo` is already a good spread
    await this.analyse(todo, faces, stop, (owner) => {
      prep.done++
      workers[owner].done++
      this.statsSoon()
      this.patch({ prep: { ...prep } })
    })
  }

  private scanFaces = false

  /** Ask each phone to analyse the photos that are waiting for it (again after a reconnect). */
  private requestScan(faces = this.scanFaces, only?: string) {
    this.scanFaces = faces
    const byOwner = new Map<string, string[]>()
    for (const m of this.pendingScan.values()) if (!only || m.ownerId === only) byOwner.set(m.ownerId, [...(byOwner.get(m.ownerId) ?? []), m.clientId])
    for (const [owner, ids] of byOwner) this.connByPlayer.get(owner)?.send({ t: 'scan', ids, faces })
  }

  /** A phone answered a scan request (details arrived, or it no longer has the photo). */
  private scanned(key: string) {
    const m = this.pendingScan.get(key)
    if (!m) return
    this.pendingScan.delete(key)
    this.onScanned?.(m.ownerId, true)
  }

  /** A phone went away: stop waiting for it (it is asked again when it is back). */
  private release(ownerId: string) {
    for (const [key, m] of this.pendingScan) if (m.ownerId === ownerId) this.pendingScan.delete(key)
    this.onScanned?.(ownerId, false)
  }

  private endPrep() {
    this.prepStop = null
    if (this.slideTimer) clearInterval(this.slideTimer)
    this.slideTimer = null
    const old = get(this.ui).slide
    if (old) URL.revokeObjectURL(old)
    if (this.engine.preparing || get(this.ui).prep) {
      this.engine.preparing = false
      this.patch({ prep: null, slide: null })
      this.sync()
    }
  }

  /** Show random folder photos while waiting, never one of those picked for the game (no spoilers). */
  private startSlides(exclude: Set<LibItem>) {
    const pool = this.library.filter((it) => !exclude.has(it)).map((it) => it.file)
    if (!pool.length) return
    const next = async () => {
      try {
        const url = URL.createObjectURL(await resizeToJpeg(pool[Math.floor(Math.random() * pool.length)], 640, 0.7))
        if (!this.slideTimer) return URL.revokeObjectURL(url)
        const old = get(this.ui).slide
        this.patch({ slide: url })
        if (old) URL.revokeObjectURL(old)
      } catch {
        /* skip this one */
      }
    }
    this.slideTimer = setInterval(next, SLIDE_MS)
    void next()
  }

  /** Photos nobody has seen yet; seen ones only as far as a game would otherwise run short. */
  private unplayed<T extends { id: string; date: number | null; gps?: LatLon | null }>(items: T[]): T[] {
    const s = this.engine.settings
    const players = this.engine.players.filter((p) => p.role === 'player').length
    const fresh = items.filter((x) => !this.played.has(x.id))
    const short = Math.min(s.deckSize, 2 * Math.max(1, players) * s.cardsToWin) - fresh.length
    if (short <= 0) return fresh
    const seen = items.filter((x) => this.played.has(x.id))
    return [...fresh, ...spreadSample(seen, short, () => 0.5)]
  }

  /** Back to the lobby with the same players; the next Start picks other photos. */
  playAgain() {
    this.stopWarm = false
    for (const id of [...this.engine.shown, ...this.engine.history.keys()]) this.played.add(id)
    this.engine.reset()
    this.sync()
    void this.warm()
  }

  // ---- starting ---------------------------------------------------------------------------
  async startGame(): Promise<boolean> {
    // pressed again while the folder photos are being analysed: go with what is ready
    if (this.prepStop) {
      this.prepStop()
      return true
    }
    const e = this.engine
    this.patch({ starting: true, error: null })
    try {
      const seated = e.players.filter((p) => p.role === 'player' && !p.pending)
      if (!seated.length) return this.fail('Wait for at least one player to join.')
      if (e.settings.famous) return await this.startFamous(seated.length)
      // nobody has a selfie: nothing to match against, so do not download the face models at all
      const h = seated.some((p) => p.embeddings.length) ? await this.ensureFaces() : null
      // the folder scan stops here: what it has read so far is what we pick from
      this.abortIndex = true
      this.stopWarm = true
      this.warmCancel?.()
      await this.scan
      await this.warmRun
      await this.analyseRest(!!h)
      const roster = seated.map((p) => ({ id: p.id, embeddings: p.embeddings }))
      const thr = e.settings.faceThreshold
      const people = (faces: Float32Array[]) => (h ? matchPeople(faces, roster, similarity, thr) : [])

      const makers = new Map<string, () => Photo>()
      const cands: Candidate[] = []
      const totalFound = this.metas.length + this.library.length
      for (const m of this.metas) {
        if (!e.player(m.ownerId) || !playable(e.rules, m) || !detailed(m)) continue
        const ppl = people(m.faces)
        cands.push({ id: m.id, date: m.date, gps: m.gps, hash: m.hash, sharp: m.sharp, w: m.w, h: m.h, people: ppl })
        makers.set(m.id, () => this.photoFromMeta(m, ppl))
      }
      this.library.forEach((it, i) => {
        const a = it.a
        if (!a || !playable(e.rules, a)) return
        const id = `lib-${i}`
        const ppl = people(a.faces)
        cands.push({ id, date: a.date, gps: a.gps, hash: a.hash, sharp: a.sharp, w: a.w, h: a.h, people: ppl })
        let full: Promise<Blob> | null = null
        makers.set(id, () => ({
          id,
          date: a.date,
          hasTime: a.hasTime,
          gps: a.gps ?? null,
          ownerId: null,
          faces: a.faces,
          people: ppl,
          load: () => {
            full ??= resizeToJpeg(it.file, 2560, 0.92).catch((err) => {
              full = null
              throw new Error(`could not read ${it.file.name} (${err?.message ?? err})`)
            })
            return full
          },
          thumb: () => resizeToJpeg(it.file, 320, 0.7),
        }))
      })
      const need = e.rules.needs
      if (!cands.length && totalFound && !this.candidates().some((c) => playable(e.rules, c)))
        return this.fail(`None of the ${totalFound} photos has a ${need}, which this game mode needs. Switch the game mode or add other photos.`)
      if (!cands.length) return this.fail('No photos yet. Load a photo folder or let players share photos.')
      const count = e.settings.deckSize
      const chosen = selectPhotos(this.unplayed(cands), {
        count,
        people: seated.map((p) => p.id),
        minPixels: 100_000,
      })
      const deck = chosen.map((c) => makers.get(c.id)!())
      this.log(
        'info',
        `Deck ready: ${deck.length} photos picked from ${cands.length} shared (${deck.filter((d) => d.ownerId).length} on phones, ${deck.filter((d) => !d.ownerId).length} from the folder)`,
      )
      return this.begin(deck, seated.length, ` with a ${need}`, ' Tiny, blurry and duplicate photos are skipped.')
    } finally {
      this.endPrep()
      this.patch({ starting: false })
      // the game did not start: carry on in the background
      if (e.phase === 'lobby') {
        this.stopWarm = false
        void this.warm()
      }
    }
  }

  /** Deal the deck and start; false (with the reason on screen) when there are too few photos. */
  private begin(deck: Photo[], players: number, extra: string, hint: string): boolean {
    const e = this.engine
    e.deck = []
    e.addToDeck(deck)
    if (!e.start())
      return this.fail(`Not enough usable photos (${deck.length}). Need at least ${players * e.rules.startingCards(e.settings) + 1}${extra}.${hint}`)
    this.sync()
    return true
  }

  /** Famous pictures instead of shared photos: spread over the years, none repeated from earlier rounds of this lobby. */
  private async startFamous(players: number): Promise<boolean> {
    const e = this.engine
    if (e.rules.needs === 'location') return this.fail('Famous pictures have no location. Switch to the timeline game, or turn them off.')
    const rows = await loadFamous().catch((err) => {
      this.log('error', `Could not load the list of famous pictures (${err?.name ?? 'Error'}: ${err?.message ?? err})`)
      return []
    })
    const pictures = this.unplayed(rows.map(famousPhoto))
    const deck = spreadSample(pictures, e.settings.deckSize)
    this.log('info', `Deck ready: ${deck.length} famous pictures picked from ${rows.length}`)
    return this.begin(deck, players, '', '')
  }

  /** A deck photo that lives on a phone: metadata and preview are here, the full image is fetched when it is played. */
  private photoFromMeta(m: MetaPhoto, people: string[]): Photo {
    return {
      id: m.id,
      clientId: m.clientId,
      date: m.date,
      hasTime: m.hasTime,
      gps: m.gps,
      ownerId: m.ownerId,
      faces: m.faces,
      people,
      load: () => this.fetchFromPhone(m.ownerId, m.clientId),
      thumb: async () => m.thumb,
    }
  }

  private fail(error: string): false {
    this.patch({ error })
    return false
  }

  snapshotNow() {
    return get(this.ui).snap
  }
}
