import { writable, get, type Writable } from 'svelte/store'
import { ClientNet } from './net'
import type { ClientMsg, HostMsg, Role, Snapshot } from './types'

export type Stage = 'connecting' | 'joining' | 'pending' | 'joined' | 'denied' | 'kicked'

export interface ClientUi {
  stage: Stage
  online: boolean
  reason: string
  snap: Snapshot | null
  me: { id: string; role: Role } | null
  /** ids of photos the host has acknowledged */
  acked: string[]
  started: boolean
  /** performance.now() at which the current snapshot arrived (for timers) */
  at: number
}

export interface JoinInfo {
  name: string
  role: Role
  password: string
  avatar: string | null
}

export class ClientGame {
  net: ClientNet
  ui: Writable<ClientUi>
  onWelcome: (m: Extract<HostMsg, { t: 'welcome' }>) => void = () => {}
  onWant: (id: string) => void = () => {}
  private info: JoinInfo | null = null
  private tokenKey: string

  constructor(
    public code: string,
    fp?: string,
  ) {
    this.tokenKey = `tpp-token-${code}`
    this.ui = writable<ClientUi>({ stage: 'connecting', online: false, reason: '', snap: null, me: null, acked: [], started: false, at: 0 })
    this.net = new ClientNet(code, fp)
    this.net.onFail = (reason) => {
      localStorage.removeItem(this.tokenKey)
      this.patch({ stage: 'denied', online: false, reason })
    }
    this.net.onStatus = (s) => this.patch({ online: s === 'open' })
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

  private saveInfo(i: JoinInfo) {
    try {
      localStorage.setItem(`${this.tokenKey}-info`, JSON.stringify({ ...i, avatar: null }))
    } catch {
      /* ignore */
    }
  }

  private loadInfo(): JoinInfo | null {
    try {
      const s = localStorage.getItem(`${this.tokenKey}-info`)
      return s ? { ...JSON.parse(s), avatar: null } : null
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
      avatar: info?.avatar ?? null,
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
        this.patch({ stage: 'joined', me: { id: m.playerId, role: m.role }, acked: m.have, started: m.started })
        this.onWelcome(m)
        break
      case 'pending':
        this.patch({ stage: 'pending' })
        break
      case 'denied':
        localStorage.removeItem(this.tokenKey)
        this.patch({ stage: 'denied', reason: m.reason })
        break
      case 'kicked':
        localStorage.removeItem(this.tokenKey)
        this.patch({ stage: 'kicked' })
        this.net.destroy()
        break
      case 'snap':
        this.patch({ snap: m.snap, at: performance.now() })
        break
      case 'meta-ack':
        this.ui.update((u) => ({ ...u, acked: [...new Set([...u.acked, ...m.ids])] }))
        break
      case 'want':
        this.onWant(m.id)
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
