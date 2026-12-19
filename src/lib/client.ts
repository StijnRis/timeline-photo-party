import { writable, get, type Writable } from 'svelte/store'
import { ClientNet, type ClientTransport } from './net'
import { BUILD } from './version'
import { clearPhonePhotos } from './persist'
import type { ClientMsg, HostMsg, Role, Snapshot } from './types'

export type Stage = 'connecting' | 'joining' | 'pending' | 'joined' | 'denied' | 'kicked' | 'version'

export interface ClientUi {
  stage: Stage
  online: boolean
  /** last network error type (e.g. peer-unavailable), shown while connecting */
  error: string
  reason: string
  /** build the host runs, known once it answers with a version mismatch */
  hostBuild: number
  snap: Snapshot | null
  me: { id: string; role: Role } | null
  /** ids of photos the host has acknowledged */
  acked: string[]
  /** ids the host refused because this phone shares more photos than it keeps, and that limit */
  refused: string[]
  limit: number
  started: boolean
  /** performance.now() at which the current snapshot arrived (for timers) */
  at: number
}

export interface JoinInfo {
  name: string
  role: Role
  password: string
}

const LAST_ROOM_KEY = 'snapster-last-room'
const LAST_ROOM_MAX_AGE_MS = 12 * 3600_000

export interface LastRoom {
  code: string
  fp: string
  password: string
  at: number
}

/** Remember the room this phone sits in, so the home screen can offer to go back after a closed tab. */
export function rememberRoom(code: string, fp?: string, password?: string) {
  try {
    localStorage.setItem(LAST_ROOM_KEY, JSON.stringify({ code, fp: fp ?? '', password: password ?? '', at: Date.now() } satisfies LastRoom))
  } catch {
    /* storage unavailable */
  }
}

export function forgetRoom(code?: string) {
  try {
    if (!code || lastRoom()?.code === code) localStorage.removeItem(LAST_ROOM_KEY)
  } catch {
    /* ignore */
  }
}

export function lastRoom(now = Date.now()): LastRoom | null {
  try {
    const r = JSON.parse(localStorage.getItem(LAST_ROOM_KEY) ?? 'null') as LastRoom | null
    return r && typeof r.code === 'string' && now - r.at < LAST_ROOM_MAX_AGE_MS ? r : null
  } catch {
    return null
  }
}

export class ClientGame {
  net: ClientTransport
  ui: Writable<ClientUi>
  onWelcome: (m: Extract<HostMsg, { t: 'welcome' }>) => void = () => {}
  onWant: (id: string) => void = () => {}
  onScan: (ids: string[], faces: boolean) => void = () => {}
  private info: JoinInfo | null = null
  private tokenKey: string

  constructor(
    public code: string,
    private fp?: string,
    net: ClientTransport = new ClientNet(code, fp),
  ) {
    this.tokenKey = `snapster-token-${code}`
    this.ui = writable<ClientUi>({
      stage: 'connecting',
      online: false,
      error: '',
      reason: '',
      hostBuild: 0,
      snap: null,
      me: null,
      acked: [],
      refused: [],
      limit: 0,
      started: false,
      at: 0,
    })
    this.net = net
    this.net.onFail = (reason) => {
      this.forget()
      this.patch({ stage: 'denied', online: false, reason })
    }
    this.net.onStatus = (s, detail) => this.patch({ online: s === 'open', ...(s === 'open' ? { error: '' } : detail ? { error: detail } : {}) })
    this.net.onMessage = (m) => this.onMessage(m)
    this.net.onOpen = () => {
      // automatic re-join with saved token after a dropped connection or reload
      const token = localStorage.getItem(this.tokenKey)
      const saved = this.info ?? this.loadInfo()
      if (token || this.info) this.sendHello(token, saved)
      else this.patch({ stage: 'joining' })
    }
  }

  start() {
    this.net.start()
  }

  /** drop the saved seat: the host will not take us back */
  private forget() {
    localStorage.removeItem(this.tokenKey)
    forgetRoom(this.code)
    void clearPhonePhotos(this.code)
  }

  private saveInfo(i: JoinInfo) {
    try {
      localStorage.setItem(`${this.tokenKey}-info`, JSON.stringify(i))
    } catch {
      /* ignore */
    }
  }

  private loadInfo(): JoinInfo | null {
    try {
      const s = localStorage.getItem(`${this.tokenKey}-info`)
      return s ? (JSON.parse(s) as JoinInfo) : null
    } catch {
      return null
    }
  }

  private patch(p: Partial<ClientUi>) {
    this.ui.update((u) => ({ ...u, ...p }))
  }

  join(info: JoinInfo) {
    this.info = info
    this.saveInfo(info)
    this.patch({ stage: 'joining', reason: '' })
    this.sendHello(localStorage.getItem(this.tokenKey), info)
  }

  private sendHello(token: string | null, info: JoinInfo | null) {
    this.net.send({
      t: 'hello',
      token,
      name: info?.name ?? '',
      role: info?.role ?? 'player',
      password: info?.password ?? '',
      build: BUILD,
    })
  }

  send(msg: ClientMsg) {
    this.net.send(msg)
  }

  /** keep-alive; call from long-running work so the host does not think we left */
  ping() {
    this.net.send({ t: 'ping' })
  }

  private onMessage(m: HostMsg) {
    switch (m.t) {
      case 'welcome':
        localStorage.setItem(this.tokenKey, m.token)
        rememberRoom(this.code, this.fp, (this.info ?? this.loadInfo())?.password)
        this.patch({ stage: 'joined', me: { id: m.playerId, role: m.role }, acked: m.have, started: m.started })
        this.onWelcome(m)
        break
      case 'pending':
        this.patch({ stage: 'pending' })
        break
      case 'denied':
        this.forget()
        this.patch({ stage: 'denied', reason: m.reason })
        break
      case 'version':
        this.patch({ stage: 'version', hostBuild: m.build })
        this.net.destroy()
        break
      case 'kicked':
        this.forget()
        this.patch({ stage: 'kicked' })
        this.net.destroy()
        break
      case 'snap':
        if (m.snap.phase === 'finished') {
          forgetRoom(this.code)
          void clearPhonePhotos(this.code)
        }
        this.patch({ snap: m.snap, at: performance.now() })
        break
      case 'meta-ack':
        this.ui.update((u) => ({
          ...u,
          acked: [...new Set([...u.acked, ...m.ids])],
          refused: [...new Set([...u.refused, ...(m.refused ?? [])])],
          limit: m.limit ?? u.limit,
        }))
        break
      case 'want':
        this.onWant(m.id)
        break
      case 'scan':
        this.onScan(m.ids, m.faces)
        break
    }
  }

  destroy() {
    this.net.destroy()
  }

  get snapshot() {
    return get(this.ui).snap
  }
}
