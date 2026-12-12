import { writable, get, type Writable } from 'svelte/store'
import { Engine, type Photo } from './engine'
import { HostNet, type Conn } from './net'
import { createIdentity } from './identity'
import { cachedAnalysis, IMAGE_RE, resizeToJpeg, type Analysis } from './analyze'
import { loadHuman, similarity } from './faces'
import { matchPeople, selectPhotos, type Candidate } from './selection'
import { randomId, randomRoomCode } from './format'
import { isValidClientMsg, publicSnapshot, safeEqual } from './validate'
import { DEFAULT_SETTINGS, type ClientMsg, type Settings, type Snapshot } from './types'

export interface Reaction {
  key: string
  emoji: string
  name: string
}

export interface IndexState {
  running: boolean
  done: number
  total: number
  skipped: number
  faces: boolean
  startedAt: number
  finished: boolean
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
  libraryCount: number
  playerPhotos: number
  error: string | null
  starting: boolean
  facesReady: boolean | null
  /** host key fingerprint, part of the join link; null until generated */
  fp: string | null
}

interface LibItem {
  file: File
  a: Analysis
}

const MAX_PLAYERS = 12
const MAX_AUDIENCE = 60

export class HostGame {
  engine: Engine
  net = new HostNet()
  ui: Writable<HostUi>
  private connByPlayer = new Map<string, Conn>()
  private playerByConn = new Map<string, string>()
  private pool: Photo[] = []
  private poolBlobs = new Map<string, Blob>()
  private library: LibItem[] = []
  private urlCache = new Map<string, Promise<string>>()
  private abortIndex = false
  private badPasswords: number[] = []
  private raf: ReturnType<typeof setTimeout> | null = null
  private wake: { release(): Promise<void> } | null = null

  constructor(public code = randomRoomCode()) {
    this.engine = new Engine(code)
    this.engine.settings = { ...DEFAULT_SETTINGS }
    this.ui = writable<HostUi>({
      net: 'connecting',
      netDetail: '',
      snap: this.engine.snapshot(),
      at: performance.now(),
      avatars: {},
      urls: {},
      currentUrl: null,
      reactions: [],
      index: { running: false, done: 0, total: 0, skipped: 0, faces: false, startedAt: 0, finished: false },
      libraryCount: 0,
      playerPhotos: 0,
      error: null,
      starting: false,
      facesReady: null,
      fp: null,
    })
    this.engine.onChange = () => this.scheduleSync()
  }

  async open() {
    this.net.onStatus = (net, d) => this.patch({ net, netDetail: d ?? '' })
    this.net.onMessage = (c, m) => this.onMessage(c, m)
    this.net.onClose = (c) => {
      const pid = this.playerByConn.get(c.id)
      this.playerByConn.delete(c.id)
      if (pid && this.connByPlayer.get(pid)?.id === c.id) {
        this.connByPlayer.delete(pid)
        this.engine.setConnected(pid, false)
      }
    }
    const identity = await createIdentity()
    this.net.identity = identity
    this.patch({ fp: identity.fp })
    await this.net.open(this.code)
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
    const snap = this.engine.snapshot()
    const avatars: Record<string, string> = {}
    for (const p of this.engine.players) if (p.avatar) avatars[p.id] = p.avatar
    this.patch({ snap, at: performance.now(), avatars, playerPhotos: this.pool.length })
    // only to peers that joined (passed hello and any password); never include the password
    this.net.broadcast({ t: 'snap', snap: publicSnapshot(snap) }, (c) => this.playerByConn.has(c.id))
    this.syncUrls()
  }

  private shownId: string | null = null

  private syncUrls() {
    const need = new Set<string>()
    for (const p of this.engine.players) for (const c of p.cards) need.add(c.id)
    for (const id of need) this.urlFor(id)
    const cur = this.engine.current
    const showing = ['turn', 'challenge', 'reveal', 'lightning', 'lightning-reveal'].includes(this.engine.phase)
    const want = showing && cur ? cur.id : null
    if (want === this.shownId) return
    this.shownId = want
    this.patch({ currentUrl: null })
    if (want) this.urlFor(want)?.then((u) => this.shownId === want && this.patch({ currentUrl: u }))
  }

  private urlFor(id: string): Promise<string> | undefined {
    const photo = this.engine.history.get(id) ?? (this.engine.current?.id === id ? this.engine.current : undefined)
    if (!photo) return undefined
    let p = this.urlCache.get(id)
    if (!p) {
      p = photo.load().then((b) => URL.createObjectURL(b))
      this.urlCache.set(id, p)
      p.then((u) => this.ui.update((s) => ({ ...s, urls: { ...s.urls, [id]: u } })))
    }
    return p
  }

  // ---- settings & moderation ---------------------------------------------------
  setSettings(patch: Partial<Settings>) {
    Object.assign(this.engine.settings, patch)
    if (patch.tokens !== undefined && this.engine.phase === 'lobby') for (const p of this.engine.players) p.tokens = patch.tokens
    this.sync()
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
    this.pool = this.pool.filter((p) => p.ownerId !== id)
    this.sync()
  }

  // ---- incoming messages -----------------------------------------------------------
  private havePhotos(pid: string): string[] {
    return this.pool.filter((p) => p.ownerId === pid).map((p) => p.clientId ?? p.id)
  }

  private onMessage(conn: Conn, msg: ClientMsg) {
    if (!isValidClientMsg(msg)) return
    if (msg.t === 'ping') return conn.send({ t: 'pong' })
    if (msg.t === 'hello') return this.onHello(conn, msg)
    const pid = this.playerByConn.get(conn.id)
    const player = pid ? this.engine.player(pid) : undefined
    if (!pid || !player || player.pending) return
    const e = this.engine
    switch (msg.t) {
      case 'faces':
        player.embeddings = msg.embeddings.slice(0, 6).map((b) => new Float32Array(b))
        break
      case 'photo':
        this.onPhoto(player.id, msg)
        break
      case 'photos-done':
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
      e.setConnected(existing.id, true)
      if (existing.pending) conn.send({ t: 'pending' })
      else conn.send({ t: 'welcome', playerId: existing.id, token: existing.token, role: existing.role, have: this.havePhotos(existing.id), started: e.locked })
      conn.send({ t: 'snap', snap: publicSnapshot(e.snapshot()) })
      return
    }
    // one player per connection; a second hello without a valid token is ignored
    if (this.playerByConn.has(conn.id)) return
    const s = e.settings
    if (s.password) {
      const now = Date.now()
      this.badPasswords = this.badPasswords.filter((t) => now - t < 60_000)
      if (this.badPasswords.length >= 5) return this.deny(conn, 'Too many wrong passwords. Try again in a minute.')
      if (!safeEqual(msg.password, s.password)) {
        this.badPasswords.push(now)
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
    const avatar = typeof msg.avatar === 'string' && msg.avatar.startsWith('data:image/') && msg.avatar.length < 30000 ? msg.avatar : null
    const p = e.addPlayer({ id: randomId(6), name, role, token: randomId(16), avatar, pending: s.requireApproval })
    this.connByPlayer.set(p.id, conn)
    this.playerByConn.set(conn.id, p.id)
    if (p.pending) conn.send({ t: 'pending' })
    else conn.send({ t: 'welcome', playerId: p.id, token: p.token, role: p.role, have: [], started: e.locked })
    this.sync()
  }

  private deny(conn: Conn, reason: string) {
    conn.send({ t: 'denied', reason })
    setTimeout(() => conn.close(), 300)
  }

  private onPhoto(ownerId: string, m: Extract<ClientMsg, { t: 'photo' }>) {
    const owner = this.engine.player(ownerId)
    if (!owner || this.engine.locked) return
    const mine = this.pool.filter((p) => p.ownerId === ownerId)
    if (mine.some((p) => p.id === m.id)) return this.connByPlayer.get(ownerId)?.send({ t: 'photo-ack', id: m.id })
    if (mine.length >= this.engine.settings.photosPerPlayer || m.data.byteLength > 3_000_000 || !isFinite(m.date)) return
    const blob = new Blob([m.data], { type: 'image/jpeg' })
    const photo: Photo = {
      id: `${ownerId}-${m.id}`.slice(0, 40),
      date: m.date,
      hasTime: m.hasTime && m.dateSource === 'exif',
      gps: m.gps ?? null,
      ownerId,
      faces: m.faces.slice(0, 12).map((b) => new Float32Array(b)),
      clientId: m.id,
      people: [],
      load: async () => blob,
    }
    this.pool.push(photo)
    owner.photosReady = this.pool.filter((p) => p.ownerId === ownerId).length
    this.connByPlayer.get(ownerId)?.send({ t: 'photo-ack', id: m.id })
    this.scheduleSync()
  }

  // ---- USB / folder library ----------------------------------------------------------
  async indexLibrary(files: File[]) {
    const images = files.filter((f) => IMAGE_RE.test(f.name) || f.type.startsWith('image/'))
    this.abortIndex = false
    const s = this.engine.settings
    const faces = !!(await this.ensureFaces())
    const ix: IndexState = { running: true, done: 0, total: images.length, skipped: 0, faces, startedAt: Date.now(), finished: false }
    this.library = []
    this.patch({ index: { ...ix }, libraryCount: 0 })
    for (const file of images) {
      if (this.abortIndex) break
      try {
        const a = await cachedAnalysis(file, { faces, allowFileDate: s.allowFileDates })
        if (a.date != null) this.library.push({ file, a })
        else ix.skipped++
      } catch {
        ix.skipped++
      }
      ix.done++
      if (ix.done % 4 === 0 || ix.done === ix.total) this.patch({ index: { ...ix }, libraryCount: this.library.length })
    }
    ix.running = false
    ix.finished = true
    this.patch({ index: { ...ix }, libraryCount: this.library.length })
  }

  cancelIndex() {
    this.abortIndex = true
  }

  async ensureFaces() {
    const h = await loadHuman()
    this.patch({ facesReady: !!h })
    return h
  }

  // ---- starting ---------------------------------------------------------------------------
  async startGame(): Promise<boolean> {
    const e = this.engine
    this.patch({ starting: true, error: null })
    try {
      const seated = e.players.filter((p) => p.role === 'player' && !p.pending)
      if (!seated.length) return this.fail('Wait for at least one player to join.')
      const h = await this.ensureFaces()
      const roster = seated.map((p) => ({ id: p.id, embeddings: p.embeddings }))
      const thr = e.settings.faceThreshold
      const people = (faces: Float32Array[]) => (h ? matchPeople(faces, roster, similarity, thr) : [])
      for (const ph of this.pool) ph.people = people(ph.faces)

      const needGps = !e.usesTimeline
      let deck: Photo[] = needGps ? this.pool.filter((p) => p.gps) : [...this.pool]
      const totalFound = this.pool.length + this.library.length
      const lib = needGps ? this.library.filter((it) => it.a.gps) : this.library
      if (lib.length) {
        const byId = new Map<string, LibItem>()
        const cands: Candidate[] = lib.map((it, i) => {
          const id = `lib-${i}`
          byId.set(id, it)
          return { id, date: it.a.date, hash: it.a.hash, sharp: it.a.sharp, w: it.a.w, h: it.a.h, people: people(it.a.faces) }
        })
        const chosen = selectPhotos(cands, { count: e.settings.libraryDeckSize, people: seated.map((p) => p.id), minPixels: 100_000 })
        for (const c of chosen) {
          const it = byId.get(c.id)!
          deck.push({
            id: c.id,
            date: it.a.date as number,
            hasTime: it.a.hasTime,
            ownerId: null,
            gps: it.a.gps ?? null,
            faces: it.a.faces,
            people: c.people,
            load: () => resizeToJpeg(it.file, 1600, 0.82),
          })
        }
      }
      if (!deck.length && needGps && totalFound) return this.fail(`None of the ${totalFound} photos has a location (GPS). Switch to timeline mode or use photos with location tags.`)
      if (!deck.length) return this.fail('No photos yet. Load a photo folder or let players upload photos.')
      e.deck = []
      e.addToDeck(deck)
      if (!e.start()) return this.fail(`Not enough photos (${deck.length}). Need at least ${seated.length * (e.versus ? 0 : e.settings.startingCards) + 1}${needGps ? ' with a location' : ''}.`)
      this.sync()
      return true
    } finally {
      this.patch({ starting: false })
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
